import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import mongoose from "mongoose";
import multer from "multer";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import QRCode from "qrcode";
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
  documentType: { type: String, enum: ["GUIAS_TRANSITO", "DNI", "EXPEDIENTE", "LICENCIA", "CE"], default: "DNI", index: true },
  documentNumber: { type: String, required: true, trim: true, index: true },
  dni: { type: String, required: true, trim: true, index: true },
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
    id: r._id, documentType: r.documentType || "DNI", documentNumber: r.documentNumber, dni: r.dni, holderName: r.holderName,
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
    const type = String(req.query.type || "DNI");
    const allowedTypes = ["GUIAS_TRANSITO", "DNI", "EXPEDIENTE", "LICENCIA", "CE"];
    if (!allowedTypes.includes(type)) return res.status(400).json({ error: "Tipo de documento no válido." });
    if (q.length < 4) return res.status(400).json({ error: "Ingresa al menos 4 caracteres." });
    const field = type === "DNI" ? "dni" : "documentNumber";
    const records = await Record.find({ documentType: type, [field]: q }).limit(5).sort({ createdAt: -1 });
    res.json(records.map(safeRecord));
  } catch (e) { res.status(500).json({ error: e.message }); }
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
    const { documentType, documentNumber, dni, holderName, issueDate, renewalDate, modality, restriction, expiryDate, status } = req.body;
    const allowedTypes = ["GUIAS_TRANSITO", "DNI", "EXPEDIENTE", "LICENCIA", "CE"];
    if (!allowedTypes.includes(documentType || "DNI") || !documentNumber || !dni || !holderName) return res.status(400).json({ error: "Tipo, número de documento, DNI y titular son obligatorios." });
    pdfId = await storeFile(f, "application/pdf");
    let photoFileId = "";
    const photo = req.files?.photo?.[0];
    if (photo) photoFileId = await storeFile(photo, photo.mimetype);
    const record = await Record.create({ documentType: documentType || "DNI", documentNumber, dni, holderName, issueDate, renewalDate, modality, restriction, expiryDate, status, pdfFileId: pdfId, pdfName: f.originalname, photoFileId });
    res.status(201).json(safeRecord(record));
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