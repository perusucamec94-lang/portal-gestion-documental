import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import mongoose from "mongoose";
import multer from "multer";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import QRCode from "qrcode";
import pdfParse from "pdf-parse";
import { GridFSBucket, ObjectId } from "mongodb";

dotenv.config();
const app = express();
app.use(cors({ origin: true }));
app.use(express.json({ limit: "1mb" }));

let bucket;
let connecting;

function buildMongoUri() {
  let uri = String(process.env.MONGODB_URI || "").trim();
  // Evita fallos cuando el valor se pega accidentalmente entre comillas en Vercel.
  if ((uri.startsWith('"') && uri.endsWith('"')) || (uri.startsWith("'") && uri.endsWith("'"))) {
    uri = uri.slice(1, -1).trim();
  }
  if (!uri) throw new Error("Falta configurar MONGODB_URI en Vercel (Production).");
  // Los usuarios SCRAM creados en Atlas autentican contra la base admin.
  if (!/[?&]authSource=/i.test(uri)) {
    uri += (uri.includes("?") ? "&" : "?") + "authSource=admin";
  }
  return uri;
}

function explainMongoError(error) {
  const message = String(error?.message || "");
  if (error?.code === 18 || /authentication failed|bad auth/i.test(message)) {
    return new Error("MongoDB rechazó la autenticación. Verifica que el usuario de Database Access y la contraseña de MONGODB_URI sean exactamente los mismos. Si cambiaste la contraseña en Atlas, pulsa Update User y actualiza MONGODB_URI en Vercel.");
  }
  if (/not authorized|IP.*whitelist|whitelist|network access/i.test(message)) {
    return new Error("MongoDB bloqueó la conexión por Network Access. Revisa la IP Access List de MongoDB Atlas.");
  }
  return new Error(`No se pudo conectar con MongoDB: ${message || "error desconocido"}`);
}

async function connectDB() {
  if (mongoose.connection.readyState === 1 && bucket) return;
  const uri = buildMongoUri();
  if (!connecting) {
    connecting = mongoose.connect(uri, { serverSelectionTimeoutMS: 10000, connectTimeoutMS: 10000, maxPoolSize: 10 })
      .then(() => {
        bucket = new GridFSBucket(mongoose.connection.db, { bucketName: "originalPdfs" });
      })
      .catch((error) => {
        bucket = undefined;
        throw explainMongoError(error);
      })
      .finally(() => { connecting = null; });
  }
  await connecting;
}
const RecordSchema = new mongoose.Schema({
  documentNumber: { type: String, required: true, trim: true, index: true },
  dni: { type: String, default: "", trim: true, index: true },
  identifiers: { type: [String], default: [], index: true },
  documentType: { type: String, default: "OTRO" },
  address: String,
  holderName: { type: String, required: true, trim: true },
  issueDate: String,
  renewalDate: String,
  modality: String,
  restriction: String,
  expiryDate: String,
  status: { type: String, enum: ["Registrado", "Pendiente", "No vigente"], default: "Registrado" },
  photoFileId: String,
  pdfFileId: { type: String, required: true },
  pdfName: String,
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});
const Record = mongoose.models.Record || mongoose.model("Record", RecordSchema);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, cb) => {
    const ok = file.mimetype === "application/pdf" || file.mimetype.startsWith("image/");
    cb(ok ? null : new Error("Solo se permiten PDF e imágenes"), ok);
  }
});
function auth(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  try {
    if (!token) throw new Error("missing");
    req.admin = jwt.verify(token, process.env.JWT_SECRET);
    if (req.admin.role !== "admin") throw new Error("invalid role");
    next();
  } catch { res.status(401).json({ error: "Sesión no válida. Inicia sesión nuevamente." }); }
}
function safeRecord(r) {
  return {
    id: r._id, documentNumber: r.documentNumber, dni: r.dni, identifiers: r.identifiers || [], documentType: r.documentType || "OTRO", address: r.address || "", holderName: r.holderName,
    issueDate: r.issueDate, renewalDate: r.renewalDate, modality: r.modality,
    restriction: r.restriction, expiryDate: r.expiryDate, status: r.status,
    pdfName: r.pdfName, pdfFileId: r.pdfFileId, photoFileId: r.photoFileId, hasPhoto: Boolean(r.photoFileId)
  };
}
async function storeFile(file, contentType) {
  const id = new ObjectId();
  await new Promise((resolve, reject) => {
    const stream = bucket.openUploadStreamWithId(id, file.originalname, { contentType });
    stream.on("error", reject); stream.on("finish", resolve); stream.end(file.buffer);
  });
  return id.toString();
}

function cleanValue(value) {
  return String(value || "").replace(/\s+/g, " ").replace(/[|•]+/g, " ").trim();
}
function findAfter(text, labels) {
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?:${escaped})\\s*[:\\-]?\\s*([^\\n\\r]{2,100})`, "i");
    const match = text.match(re);
    if (match) {
      const value = cleanValue(match[1]).replace(/^(?:DNI\.?\s*\/\s*C\.?E\.?\s*)/i, "");
      if (value && !/^(titular|fecha|modalidad|restricci[oó]n|domicilio)$/i.test(value)) return value;
    }
  }
  return "";
}
function extractIdentifiers(text) {
  const candidates = [];
  const patterns = [
    /(?:DNI|DOC(?:UMENTO)?\s*(?:DE\s*)?IDENTIDAD)\s*[:#.-]?\s*([0-9]{8})/ig,
    /(?:CARN[EÉ]T\s*DE\s*EXTRANJER[IÍ]A|C\.?E\.?)\s*[:#.-]?\s*([0-9]{8,12})/ig,
    /(?:N[ÚU]M(?:ERO)?\.?\s*(?:DE\s*)?(?:LICENCIA|LIC\.?))\s*[:#.-]?\s*([A-Z0-9-]{4,24})/ig,
    /(?:N[ÚU]M(?:ERO)?\.?\s*(?:DE\s*)?EXPEDIENTE|EXPEDIENTE)\s*[:#.-]?\s*([A-Z0-9-]{4,30})/ig,
    /(?:GU[IÍ]A\s*(?:DE\s*)?(?:TR[AÁ]NSITO)?|RESOLUCI[ÓO]N)\s*(?:N[°º.]?\s*)?[:#.-]?\s*([A-Z0-9/-]{4,30})/ig
  ];
  for (const re of patterns) for (const m of text.matchAll(re)) if (m[1]) candidates.push(m[1].trim());
  return [...new Set(candidates)];
}
function parseDate(value) {
  if (!value) return "";
  const m = value.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`;
  const iso = value.match(/(\d{4})-(\d{2})-(\d{2})/);
  return iso ? iso[0] : "";
}
async function extractPdfData(file) {
  const parsed = await pdfParse(file.buffer);
  const text = String(parsed.text || "").replace(/\u0000/g, " ");
  if (text.trim().length < 20) {
    return { readable: false, warning: "Este PDF parece escaneado o no contiene texto seleccionable. La extracción automática no pudo leerlo; completa los campos manualmente y revisa el documento original.", identifiers: [] };
  }
  const identifiers = extractIdentifiers(text);
  const holderName = findAfter(text, ["TITULAR", "NOMBRE COMPLETO", "APELLIDOS Y NOMBRES", "NOMBRES Y APELLIDOS", "NOMBRE"]);
  const dni = findAfter(text, ["DNI/C.E.", "DNI / C.E.", "DNI", "CARNET DE EXTRANJERÍA"]);
  const documentNumber = findAfter(text, ["N° DE LICENCIA", "N.º DE LICENCIA", "N° LICENCIA", "NÚMERO DE LICENCIA", "N° DE DOCUMENTO", "NÚMERO DE DOCUMENTO", "N° DE EXPEDIENTE", "EXPEDIENTE", "N° DE GUÍA", "RESOLUCIÓN"]);
  const issue = findAfter(text, ["FEC. EMISIÓN", "FECHA DE EMISIÓN", "FECHA EMISION"]);
  const renewal = findAfter(text, ["FEC. RENOVACIÓN", "FECHA DE RENOVACIÓN", "FECHA RENOVACION"]);
  const expiry = findAfter(text, ["VENCIMIENTO", "FECHA DE VENCIMIENTO", "FECHA DE CADUCIDAD"]);
  const modality = findAfter(text, ["MODALIDAD"]);
  const restriction = findAfter(text, ["RESTRICCIÓN", "RESTRICCION"]);
  const address = findAfter(text, ["DOMICILIO", "DIRECCIÓN", "DIRECCION"]);
  const cleanNumber = (v) => cleanValue(v).replace(/^(N[°º.]?\s*)/i, "").slice(0,100);
  return {
    readable: true, warning: "",
    fields: {
      holderName: cleanValue(holderName).slice(0,160),
      dni: (cleanValue(dni).match(/[A-Z0-9-]{6,15}/i) || [""])[0],
      documentNumber: cleanNumber(documentNumber),
      issueDate: parseDate(issue), renewalDate: parseDate(renewal), expiryDate: parseDate(expiry),
      modality: cleanValue(modality).slice(0,160), restriction: cleanValue(restriction).slice(0,160),
      address: cleanValue(address).slice(0,240)
    },
    identifiers
  };
}
app.get("/api/health", async (_req, res) => {
  try { await connectDB(); res.json({ ok: true, database: "connected" }); }
  catch (e) { res.status(503).json({ ok: false, error: e.message }); }
});
app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD_HASH || !process.env.JWT_SECRET)
      return res.status(503).json({ error: "Configura ADMIN_EMAIL, ADMIN_PASSWORD_HASH y JWT_SECRET en las variables de entorno." });
    const validEmail = String(email || "").toLowerCase() === process.env.ADMIN_EMAIL.toLowerCase();
    const validPassword = await bcrypt.compare(String(password || ""), process.env.ADMIN_PASSWORD_HASH);
    if (!validEmail || !validPassword) return res.status(401).json({ error: "Credenciales incorrectas." });
    const token = jwt.sign({ role: "admin", email }, process.env.JWT_SECRET, { expiresIn: "8h" });
    res.json({ token, email });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get("/api/records/search", async (req, res) => {
  try {
    await connectDB();
    const q = String(req.query.q || "").trim();
    if (q.length < 4) return res.status(400).json({ error: "Ingresa al menos 4 caracteres." });
    const records = await Record.find({ $or: [
      { dni: q }, { documentNumber: q }, { identifiers: q }
    ] }).limit(5).sort({ createdAt: -1 });
    res.json(records.map(safeRecord));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post("/api/records/extract", auth, upload.single("pdf"), async (req, res) => {
  try {
    await connectDB();
    if (!req.file || req.file.mimetype !== "application/pdf") return res.status(400).json({ error: "Adjunta un PDF válido." });
    const result = await extractPdfData(req.file);
    res.json(result);
  } catch (e) { res.status(422).json({ error: `No se pudo analizar el PDF: ${e.message}` }); }
});
app.get("/api/records", auth, async (_req, res) => {
  try { await connectDB(); const rows = await Record.find().sort({ createdAt: -1 }).limit(200); res.json(rows.map(safeRecord)); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.post("/api/records", auth, upload.fields([{ name: "pdf", maxCount: 1 }, { name: "photo", maxCount: 1 }]), async (req, res) => {
  let pdfId;
  try {
    await connectDB();
    const f = req.files?.pdf?.[0];
    if (!f || f.mimetype !== "application/pdf") return res.status(400).json({ error: "Adjunta el PDF original en formato PDF." });
    const { documentNumber, dni, holderName, issueDate, renewalDate, modality, restriction, expiryDate, status, address, documentType, identifiers } = req.body;
    if (!documentNumber?.trim() && !dni?.trim() && !holderName?.trim() && !identifiers) return res.status(400).json({ error: "Completa o revisa al menos un identificador o el nombre del titular." });
    pdfId = await storeFile(f, "application/pdf");
    let photoFileId = "";
    const photo = req.files?.photo?.[0];
    if (photo) photoFileId = await storeFile(photo, photo.mimetype);
    let ids = [];
    try { ids = Array.isArray(JSON.parse(identifiers || "[]")) ? JSON.parse(identifiers || "[]") : []; } catch {}
    ids = [...new Set([...ids, documentNumber, dni].map(x => String(x || "").trim()).filter(Boolean))];
    const record = await Record.create({
      documentNumber: String(documentNumber || ids[0] || f.originalname).trim(),
      dni: String(dni || "").trim(), holderName: String(holderName || "POR REVISAR").trim(),
      issueDate, renewalDate, modality, restriction, expiryDate, address,
      documentType: documentType || "OTRO", identifiers: ids,
      status, pdfFileId: pdfId, pdfName: f.originalname, photoFileId
    });
    res.status(201).json(safeRecord(record));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.put("/api/records/:id", auth, upload.fields([{ name: "pdf", maxCount: 1 }, { name: "photo", maxCount: 1 }]), async (req, res) => {
  try {
    await connectDB();
    const record = await Record.findById(req.params.id);
    if (!record) return res.status(404).json({ error: "Registro no encontrado." });
    for (const key of ["documentNumber","dni","holderName","issueDate","renewalDate","modality","restriction","expiryDate","status","address","documentType"]) {
      if (req.body[key] !== undefined) record[key] = req.body[key];
    }
    if (req.body.identifiers !== undefined) {
      try { record.identifiers = JSON.parse(req.body.identifiers); } catch {}
    }
    const pdf = req.files?.pdf?.[0];
    if (pdf) {
      const old = record.pdfFileId;
      record.pdfFileId = await storeFile(pdf, "application/pdf");
      record.pdfName = pdf.originalname;
      if (old) await bucket.delete(new ObjectId(old)).catch(() => {});
    }
    const photo = req.files?.photo?.[0];
    if (photo) {
      const old = record.photoFileId;
      record.photoFileId = await storeFile(photo, photo.mimetype);
      if (old) await bucket.delete(new ObjectId(old)).catch(() => {});
    }
    record.updatedAt = new Date();
    await record.save();
    res.json(safeRecord(record));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.delete("/api/records/:id", auth, async (req, res) => {
  try {
    await connectDB();
    const r = await Record.findById(req.params.id);
    if (!r) return res.status(404).json({ error: "Registro no encontrado." });
    for (const id of [r.pdfFileId, r.photoFileId].filter(Boolean)) {
      await bucket.delete(new ObjectId(id)).catch(() => {});
    }
    await r.deleteOne();
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get("/api/files/:id", async (req, res) => {
  try {
    await connectDB();
    const id = new ObjectId(req.params.id);
    const file = await mongoose.connection.db.collection("originalPdfs.files").findOne({ _id: id });
    if (!file) return res.status(404).send("Archivo no encontrado");
    res.set("Content-Type", file.contentType || "application/octet-stream");
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Cache-Control", "private, no-store");
    res.set("Content-Disposition", `inline; filename="${encodeURIComponent(file.filename || "documento")}"`);
    bucket.openDownloadStream(id).pipe(res);
  } catch { res.status(400).send("Identificador de archivo inválido"); }
});
app.get("/api/records/:id/qr", async (req, res) => {
  try {
    await connectDB();
    const r = await Record.findById(req.params.id);
    if (!r) return res.status(404).json({ error: "Registro no encontrado." });
    const url = `${req.protocol}://${req.get("host")}/api/files/${r.pdfFileId}`;
    const dataUrl = await QRCode.toDataURL(url, { width: 280, margin: 1 });
    res.json({ qr: dataUrl, url });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.use((err, _req, res, _next) => res.status(400).json({ error: err.message || "Solicitud incorrecta." }));
export default app;

if (process.env.NODE_ENV !== "production") {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`API lista en http://localhost:${port}`));
}
