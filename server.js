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
  expediente: { type: String, default: "", trim: true, index: true },
  identifiers: { type: [String], default: [], index: true },
  documentType: { type: String, default: "OTRO" },
  address: String,
  holderName: { type: String, required: true, trim: true },
  issueDate: String,
  renewalDate: String,
  modality: String,
  restriction: String,
  expiryDate: String,
  evaluation: {
    theoreticalModality: { type: String, default: "" },
    theoreticalResult: { type: String, default: "" },
    practicalModality: { type: String, default: "" },
    practicalWeaponType: { type: String, default: "" },
    practicalResult: { type: String, default: "" },
    shootingWeapon: { type: String, default: "" },
    shootingImpacts: { type: String, default: "" },
    shootingResult: { type: String, default: "" },
    finalResult: { type: String, default: "" }
  },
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
    id: r._id, documentNumber: r.documentNumber, dni: r.dni, expediente: r.expediente || "", identifiers: r.identifiers || [], documentType: r.documentType || "OTRO", address: r.address || "", holderName: r.holderName,
    issueDate: r.issueDate, renewalDate: r.renewalDate, modality: r.modality,
    restriction: r.restriction, expiryDate: r.expiryDate, status: r.status,
    evaluation: r.evaluation || {},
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

function readEvaluation(body = {}) {
  const keys = [
    "theoreticalModality", "theoreticalResult",
    "practicalModality", "practicalWeaponType", "practicalResult",
    "shootingWeapon", "shootingImpacts", "shootingResult", "finalResult"
  ];
  return Object.fromEntries(keys.map(key => [key, String(body[key] || "").trim().slice(0, 160)]));
}

function cleanValue(value) {
  return String(value || "").replace(/\s+/g, " ").replace(/[|•]+/g, " ").trim();
}
function normalizePdfLabel(value) {
  return String(value || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[º°]/g, "N").replace(/\s+/g, " ").trim().toUpperCase();
}
function pdfLines(text) {
  return String(text || "").replace(/\u0000/g, " ").replace(/\r/g, "\n")
    .split("\n").map(line => line.replace(/\s+/g, " ").trim()).filter(Boolean);
}
function valueOnOrAfter(lines, labelPatterns, options = {}) {
  const { allowNextLine = true, maxLength = 180 } = options;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const normalized = normalizePdfLabel(line);
    for (const pattern of labelPatterns) {
      const match = normalized.match(pattern);
      if (!match) continue;
      let value = line.slice(match.index + match[0].length).replace(/^[\s:;#-]+/, "").trim();
      if (value && !/^(?:N|NRO|NUMERO|FECHA|TITULAR|MODALIDAD|RESTRICCION|VENCIMIENTO|EXPEDIENTE)\s*$/i.test(value)) {
        return cleanValue(value).slice(0, maxLength);
      }
      if (allowNextLine) {
        for (let j = i + 1; j < Math.min(lines.length, i + 3); j++) {
          const next = lines[j];
          if (/^(?:ADVERTENCIAS|OBSERVACIONES|FIRMADO DIGITALMENTE|VALIDAR LA LICENCIA)/i.test(normalizePdfLabel(next))) break;
          if (next && !labelPatterns.some(p => p.test(normalizePdfLabel(next)))) {
            return cleanValue(next).slice(0, maxLength);
          }
        }
      }
    }
  }
  return "";
}
function parseDate(value) {
  if (!value) return "";
  const m = String(value).match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`;
  const iso = String(value).match(/(\d{4})-(\d{2})-(\d{2})/);
  return iso ? iso[0] : "";
}
function extractIdentifiers(text, fields = {}) {
  const values = [
    fields.documentNumber,
    fields.dni,
    fields.expediente
  ].map(value => String(value || "").trim()).filter(Boolean);
  return [...new Set(values)];
}
async function extractPdfData(file) {
  const parsed = await pdfParse(file.buffer);
  const text = String(parsed.text || "").replace(/\u0000/g, " ");
  if (text.trim().length < 20) {
    return {
      readable: false,
      warning: "Este PDF parece escaneado o no contiene texto seleccionable. Se requiere OCR para extraer sus datos.",
      identifiers: []
    };
  }

  const lines = pdfLines(text);
  const holderName = valueOnOrAfter(lines, [
    /TITULAR\s*:?/,
    /NOMBRE\s+COMPLETO\s*:?/,
    /APELLIDOS\s+Y\s+NOMBRES\s*:?/,
    /NOMBRES\s+Y\s+APELLIDOS\s*: ?/
  ]);

  const dniLine = valueOnOrAfter(lines, [
    /DNI\s*\/\s*C\.?\s*E\.?\s*:?/,
    /DNI\s*\/\s*CE\s*:?/,
    /DNI\s*: ?/,
    /CARNET\s+DE\s+EXTRANJERIA\s*: ?/,
    /CARNE\s+DE\s+EXTRANJERIA\s*: ?/
  ], { maxLength: 40 });
  const dni = (dniLine.match(/[A-Z0-9-]{6,15}/i) || [""])[0];

  let documentNumber = "";
  const titleIndex = lines.findIndex(line => /LICENCIA\s+(?:ELECTRONICA\s+)?(?:DE\s+)?USO/i.test(normalizePdfLabel(line)));
  if (titleIndex >= 0) {
    for (let i = titleIndex + 1; i < Math.min(lines.length, titleIndex + 4); i++) {
      const number = lines[i].match(/\bN\s*[°º.]?\s*([A-Z0-9-]{4,24})\b/i);
      if (number) { documentNumber = number[1]; break; }
    }
  }
  if (!documentNumber) {
    const labelled = valueOnOrAfter(lines, [
      /NUMERO\s+DE\s+LICENCIA\s*:?/,
      /N\s+DE\s+LICENCIA\s*:?/,
      /N\s+LICENCIA\s*: ?/
    ], { maxLength: 100 });
    documentNumber = (labelled.match(/[A-Z0-9-]{4,24}/i) || [""])[0];
  }

  const issueRaw = valueOnOrAfter(lines, [
    /FEC\.?\s*EMISION\s*: ?/,
    /FECHA\s+DE\s+EMISION\s*: ?/
  ], { maxLength: 40 });
  const renewalRaw = valueOnOrAfter(lines, [
    /FEC\.?\s*RENOVACION\s*: ?/,
    /FECHA\s+DE\s+RENOVACION\s*: ?/
  ], { maxLength: 40 });
  const modality = valueOnOrAfter(lines, [/MODALIDAD(?:ES)?\s*: ?/], { maxLength: 160 });
  const restrictionLine = lines.find(line => /RESTRICCION/i.test(normalizePdfLabel(line))) || "";
  const restrictionMatch = restrictionLine.match(/RESTRICCI[ÓO]N\s*:?\s*(.*)$/i);
  const restriction = cleanValue(restrictionMatch?.[1] || "").slice(0,160);

  let expiryRaw = "";
  const expiryIndex = lines.findIndex(line => /VENCIMIENTO|FECHA\s+DE\s+CADUCIDAD/i.test(normalizePdfLabel(line)));
  if (expiryIndex >= 0) {
    for (let i = expiryIndex; i < Math.min(lines.length, expiryIndex + 5); i++) {
      const date = lines[i].match(/\b\d{1,2}[/-]\d{1,2}[/-]\d{4}\b/);
      if (date) { expiryRaw = date[0]; break; }
    }
  }

  let expediente = "";
  const expedienteIndex = lines.findIndex(line => /EXPEDIENTE/i.test(normalizePdfLabel(line)));
  if (expedienteIndex >= 0) {
    for (let i = expedienteIndex; i < Math.min(lines.length, expedienteIndex + 4); i++) {
      const candidate = lines[i].match(/[A-Z0-9-]{4,30}/i);
      if (candidate && !/^EXPEDIENTE$/i.test(candidate[0])) { expediente = candidate[0]; break; }
    }
  }

  const fields = {
    documentNumber: String(documentNumber || "").trim(),
    dni: String(dni || "").trim(),
    holderName: cleanValue(holderName).slice(0,160),
    issueDate: parseDate(issueRaw),
    renewalDate: parseDate(renewalRaw),
    modality: cleanValue(modality).slice(0,160),
    restriction: cleanValue(restriction).slice(0,160),
    expiryDate: parseDate(expiryRaw),
    expediente
  };
  const identifiers = extractIdentifiers(text, fields);
  const hasKeyData = Boolean(fields.documentNumber || fields.dni || fields.expediente || fields.holderName);
  return {
    readable: true,
    warning: hasKeyData
      ? "Se extrajeron los campos disponibles. Revisa el resultado antes de registrar; los campos no encontrados quedarán vacíos."
      : "El PDF contiene texto, pero no se identificaron los datos principales.",
    fields,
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
  try {
    await connectDB();
    const f = req.files?.pdf?.[0];
    if (!f || f.mimetype !== "application/pdf") return res.status(400).json({ error: "Adjunta el PDF original en formato PDF." });
    const photo = req.files?.photo?.[0];
    if (!photo) return res.status(400).json({ error: "Adjunta la fotografía de la persona." });

    const extracted = await extractPdfData(f);
    const fields = extracted.fields || {};
    const ids = [...new Set([
      ...(extracted.identifiers || []),
      fields.documentNumber, fields.dni, fields.expediente
    ].map(x => String(x || "").trim()).filter(Boolean))];

    if (!extracted.readable || !ids.length) {
      return res.status(422).json({
        error: extracted.warning || "No se pudieron identificar números de consulta en el PDF. No se guardó el registro.",
        extraction: extracted
      });
    }

    const pdfId = await storeFile(f, "application/pdf");
    let photoFileId = "";
    try {
      photoFileId = await storeFile(photo, photo.mimetype);
      const record = await Record.create({
        documentNumber: fields.documentNumber || fields.expediente || ids[0],
        dni: fields.dni || "",
        expediente: fields.expediente || "",
        holderName: fields.holderName || "DATO NO IDENTIFICADO",
        issueDate: fields.issueDate || "",
        renewalDate: fields.renewalDate || "",
        modality: fields.modality || "",
        restriction: fields.restriction || "",
        expiryDate: fields.expiryDate || "",
        evaluation: readEvaluation(req.body),
        address: "",
        documentType: "OTRO",
        identifiers: ids,
        status: "Registrado",
        pdfFileId: pdfId,
        pdfName: f.originalname,
        photoFileId
      });
      res.status(201).json(safeRecord(record));
    } catch (e) {
      await bucket.delete(new ObjectId(pdfId)).catch(() => {});
      if (photoFileId) await bucket.delete(new ObjectId(photoFileId)).catch(() => {});
      throw e;
    }
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.put("/api/records/:id", auth, upload.fields([{ name: "pdf", maxCount: 1 }, { name: "photo", maxCount: 1 }]), async (req, res) => {
  try {
    await connectDB();
    const record = await Record.findById(req.params.id);
    if (!record) return res.status(404).json({ error: "Registro no encontrado." });

    const pdf = req.files?.pdf?.[0];
    if (pdf) {
      const extracted = await extractPdfData(pdf);
      const fields = extracted.fields || {};
      const ids = [...new Set([
        ...(extracted.identifiers || []),
        fields.documentNumber, fields.dni, fields.expediente
      ].map(x => String(x || "").trim()).filter(Boolean))];
      if (!extracted.readable || !ids.length) {
        return res.status(422).json({ error: extracted.warning || "No se pudieron extraer identificadores del nuevo PDF." });
      }
      const old = record.pdfFileId;
      record.pdfFileId = await storeFile(pdf, "application/pdf");
      record.pdfName = pdf.originalname;
      record.documentNumber = fields.documentNumber || fields.expediente || ids[0];
      record.dni = fields.dni || "";
      record.expediente = fields.expediente || "";
      record.identifiers = ids;
      record.holderName = fields.holderName || "DATO NO IDENTIFICADO";
      record.issueDate = fields.issueDate || "";
      record.renewalDate = fields.renewalDate || "";
      record.modality = fields.modality || "";
      record.restriction = fields.restriction || "";
      record.expiryDate = fields.expiryDate || "";
      record.address = "";
      if (old) await bucket.delete(new ObjectId(old)).catch(() => {});
    }

    record.evaluation = readEvaluation(req.body);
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
