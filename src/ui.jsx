import React, { useEffect, useState } from "react";
import {
  Search, ShieldCheck, FileText, Upload, LogIn, LogOut, Trash2,
  QrCode, UserRound, ExternalLink, Download, LockKeyhole
} from "lucide-react";

const API = "/api";
const title = import.meta.env.VITE_PORTAL_TITLE || "Portal de Gestión Documental";
const ADMIN_PATH = "/gestion-privada";
const authHeaders = (token) => ({ Authorization: `Bearer ${token}` });

async function readApiResponse(response) {
  const raw = await response.text();
  let data;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    throw new Error(
      `El servidor devolvió una respuesta inesperada (HTTP ${response.status}). ` +
      "Revisa los registros de la función API en Vercel y la configuración de acceso de MongoDB Atlas."
    );
  }
  if (!response.ok) {
    throw new Error(data?.error || `La solicitud falló (HTTP ${response.status}).`);
  }
  return data;
}

function Header() {
  return <header className="topbar">
    <a className="brand" href="/" aria-label="Inicio">
      <div className="brandmark">GD</div>
      <div><strong>{title}</strong><small>Consulta y gestión de documentos digitales</small></div>
    </a>
    <span className="topbar-note"><ShieldCheck size={15}/> Consulta documental</span>
  </header>;
}

function SearchPage() {
  const [q,setQ]=useState("");
  const [documentType,setDocumentType]=useState("DNI");
  const [busy,setBusy]=useState(false);
  const [rows,setRows]=useState([]);
  const [error,setError]=useState("");
  async function search(e) {
    e.preventDefault(); setBusy(true); setError(""); setRows([]);
    try {
      const r=await fetch(`${API}/records/search?q=${encodeURIComponent(q.trim())}&type=${encodeURIComponent(documentType)}`);
      const d=await readApiResponse(r);
      setRows(d);
      if(!d.length) setError("No se encontraron coincidencias en este portal.");
    } catch(e) { setError(e.message || "No fue posible completar la consulta."); }
    finally { setBusy(false); }
  }
  return <main className="main public-main">
    <div className="ambient ambient-left" aria-hidden="true">{Array.from({length:6},(_,i)=><span className="ornament" key={`left-${i}`}>GD</span>)}</div>
    <div className="ambient ambient-right" aria-hidden="true">{Array.from({length:6},(_,i)=><span className="ornament" key={`right-${i}`}>GD</span>)}</div>
    <section className="public-shell">
      <section className="hero">
        <div className="eyebrow"><span className="pulse"/> ACCESO A DOCUMENTOS REGISTRADOS</div>
        <h1>Consulta de documentos<br/><em>en línea</em></h1>
        <p>Ingresa los datos solicitados para localizar un documento original incorporado a este portal independiente.</p>
        <div className="inner-consult">
          <div className="inner-title">CONSULTA DOCUMENTAL</div>
          <form className="searchbox searchbox-stacked" onSubmit={search}>
            <label className="search-type-label" htmlFor="public-document-type">Tipo de documento</label>
            <select id="public-document-type" className="document-type-select" value={documentType} onChange={e=>setDocumentType(e.target.value)}>
              <option value="GUIAS_TRANSITO">GUÍAS DE TRÁNSITO Y RESOLUCIONES – GEPP</option>
              <option value="DNI">DNI</option>
              <option value="EXPEDIENTE">NÚMERO DE EXPEDIENTE</option>
              <option value="LICENCIA">NÚMERO DE LICENCIA</option>
              <option value="CE">CARNET DE EXTRANJERÍA</option>
            </select>
            <div className="search-entry"><Search size={21}/>
            <input value={q} onChange={e=>setQ(e.target.value)} placeholder={`Ingresa ${documentType === "DNI" ? "DNI" : documentType === "CE" ? "número de carnet de extranjería" : "número de documento"}`} required minLength={4}/>
            <button disabled={busy}>{busy?"Consultando…":"Consultar"}</button>
            </div>
          </form>
          <div className="privacy"><ShieldCheck size={15}/> Consulta de documentos cargados en este portal independiente.</div>
          <div className="consult-help">
            <strong>¿Cómo realizar una consulta?</strong>
            <p>Escribe el número de DNI o el número de documento y pulsa <b>Consultar</b>. Si existe un registro coincidente, podrás revisar sus datos y abrir el PDF original asociado.</p>
          </div>
        </div>
        <div className="public-actions">
          <div><span className="feature-icon"><FileText/></span><strong>Archivo digital</strong><small>Acceso al PDF original incorporado al registro.</small></div>
          <div><span className="feature-icon"><QrCode/></span><strong>Código QR</strong><small>Acceso directo al archivo digital asociado.</small></div>
          <div><span className="feature-icon"><LockKeyhole/></span><strong>Gestión privada</strong><small>Administración separada mediante acceso protegido.</small></div>
        </div>
      </section>
    </section>
    {error&&<div className="notice search-notice">{error}</div>}
    {rows.map(r=><Result key={r.id} record={r}/>)}
    <p className="disclaimer">Este es un portal independiente de gestión documental. No pertenece ni representa a una entidad pública y no sustituye la validación ante la entidad emisora.</p>
  </main>;
}

function Result({record:r}) {
  const [qr,setQr]=useState("");
  const [qrUrl,setQrUrl]=useState("");
  useEffect(()=>{
    let active=true;
    fetch(`${API}/records/${r.id}/qr`).then(readApiResponse).then(x=>{
      if(active){setQr(x.qr||"");setQrUrl(x.url||"");}
    }).catch(()=>{});
    return ()=>{active=false;};
  },[r.id]);
  return <section className="result">
    <div className="result-banner"><span>RESULTADO DE CONSULTA</span><strong>Documento registrado en el portal</strong></div>
    <div className="result-head">
      <div><span className="eyebrow">VERIFICACIÓN DE DOCUMENTO</span><h2>{r.holderName}</h2><p>N.º de documento: <b>{r.documentNumber}</b></p></div>
      <span className={`status ${r.status==="Registrado"?"ok":"pending"}`}>{r.status}</span>
    </div>
    <div className="result-body">
      <div className="details">
        <Detail label="DNI / C.E." value={r.dni}/>
        <Detail label="Fecha de emisión" value={r.issueDate}/>
        <Detail label="Fecha de renovación" value={r.renewalDate}/>
        <Detail label="Modalidad" value={r.modality}/>
        <Detail label="Restricción" value={r.restriction}/>
        <Detail label="Vencimiento" value={r.expiryDate}/>
      </div>
      <div className="result-side">
        {r.hasPhoto && <img className="holder-photo" src={`${API}/files/${r.photoFileId}`} alt="Fotografía asociada al registro"/>}
        <div className="qr-area">
          {qr?<img className="qr-image" src={qr} alt="Código QR para abrir el PDF original"/>:<div className="qr-placeholder"><QrCode/></div>}
          <strong>Documento digital original</strong>
          {qrUrl && <a href={qrUrl} target="_blank" rel="noreferrer"><ExternalLink size={14}/> Abrir PDF</a>}
          {qr && <a href={qr} download={`QR-${r.documentNumber}.png`}><Download size={14}/> Descargar QR</a>}
          <a href={`${API}/files/${r.pdfFileId}`} target="_blank" rel="noreferrer"><FileText size={14}/> Ver archivo PDF</a>
        </div>
      </div>
    </div>
    <div className="result-foot"><ShieldCheck size={15}/> El archivo PDF se muestra en su formato original; los datos anteriores corresponden al registro del portal.</div>
  </section>;
}
function Detail({label,value}) {
  return <div className="detail"><small>{label}</small><strong>{value||"—"}</strong></div>;
}

function Admin({token,onLogout}) {
  const [rows,setRows]=useState([]);
  const [msg,setMsg]=useState("");
  const [busy,setBusy]=useState(false);
  async function load(){
    const r=await fetch(`${API}/records`,{headers:authHeaders(token)});
    let d;
    try { d = await readApiResponse(r); } catch (e) { setMsg(e.message); if(r.status===401)onLogout(); return; }
    setRows(d);
  }
  useEffect(()=>{load();},[]);
  async function submit(e){
    e.preventDefault();const formElement=e.currentTarget;setBusy(true);setMsg("");
    const form=new FormData(formElement);
    try{
      const r=await fetch(`${API}/records`,{method:"POST",headers:authHeaders(token),body:form});
      const d=await readApiResponse(r);
      setMsg("Registro guardado correctamente.");formElement.reset();await load();
    }catch(e){setMsg(e.message);}finally{setBusy(false);}
  }
  async function remove(id){
    if(!confirm("¿Eliminar este registro y sus archivos?"))return;
    const r=await fetch(`${API}/records/${id}`,{method:"DELETE",headers:authHeaders(token)});
    const d=await readApiResponse(r);setMsg("Registro eliminado.");load();
  }
  return <main className="admin-main">
    <div className="admin-title"><div><span className="eyebrow">ACCESO PRIVADO</span><h1>Panel de gestión</h1><p>Registra documentos originales y administra los archivos asociados.</p></div><button className="ghost" onClick={onLogout}><LogOut size={16}/> Salir</button></div>
    <div className="admin-grid">
      <form className="panel form-panel" onSubmit={submit}>
        <h2><Upload size={19}/> Nuevo registro</h2>
        <div className="form-grid">
          <label>Tipo de documento *<select name="documentType" defaultValue="DNI"><option value="GUIAS_TRANSITO">GUÍAS DE TRÁNSITO Y RESOLUCIONES – GEPP</option><option value="DNI">DNI</option><option value="EXPEDIENTE">NÚMERO DE EXPEDIENTE</option><option value="LICENCIA">NÚMERO DE LICENCIA</option><option value="CE">CARNET DE EXTRANJERÍA</option></select></label>
          <label>N.º de documento *<input name="documentNumber" required/></label>
          <label>DNI / C.E. del titular *<input name="dni" required/></label>
          <label className="wide">Nombre completo del titular *<input name="holderName" required/></label>
          <label>Fecha de emisión<input name="issueDate" type="date"/></label>
          <label>Fecha de renovación<input name="renewalDate" type="date"/></label>
          <label>Modalidad<input name="modality"/></label>
          <label>Vencimiento<input name="expiryDate" type="date"/></label>
          <label>Restricción<input name="restriction"/></label>
          <label>Estado<select name="status"><option>Registrado</option><option>Pendiente</option><option>No vigente</option></select></label>
          <label className="wide">PDF original *<input name="pdf" type="file" accept="application/pdf" required/><small>PDF hasta 12 MB. Se conserva como archivo original.</small></label>
          <label className="wide">Fotografía asociada (opcional)<input name="photo" type="file" accept="image/*"/></label>
        </div>
        <button className="primary full" disabled={busy}>{busy?"Guardando…":"Guardar registro"}</button>
        {msg&&<div className="notice">{msg}</div>}
      </form>
      <section className="panel"><h2><FileText size={19}/> Registros recientes</h2><div className="record-list">
        {rows.map(r=><div className="record-row" key={r.id}><div><strong>{r.holderName}</strong><small>{r.documentNumber} · DNI {r.dni}</small></div><button className="icon-btn danger" onClick={()=>remove(r.id)} title="Eliminar"><Trash2 size={17}/></button></div>)}
        {!rows.length&&<p className="muted">Todavía no hay registros.</p>}
      </div></section>
    </div>
  </main>;
}

function Login({onLogin}) {
  const [email,setEmail]=useState("");const [password,setPassword]=useState("");const [error,setError]=useState("");const [busy,setBusy]=useState(false);
  async function submit(e){
    e.preventDefault();setBusy(true);setError("");
    try{
      const r=await fetch(`${API}/auth/login`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,password})});
      const d=await readApiResponse(r);
      onLogin(d.token);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <main className="login-wrap"><form className="panel login" onSubmit={submit}>
    <div className="feature-icon"><UserRound/></div><span className="eyebrow">ÁREA RESTRINGIDA</span>
    <h1>Acceso administrativo</h1><p>Ingresa con las credenciales privadas del responsable del portal.</p>
    <label>Correo electrónico<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required autoComplete="username"/></label>
    <label>Contraseña<input type="password" value={password} onChange={e=>setPassword(e.target.value)} required autoComplete="current-password"/></label>
    <button className="primary full" disabled={busy}><LogIn size={17}/>{busy?"Ingresando…":"Ingresar"}</button>
    {error&&<div className="notice">{error}</div>}
  </form></main>;
}

function App() {
  const isAdminPath=window.location.pathname.replace(/\/+$/,"")===ADMIN_PATH;
  const [token,setToken]=useState(()=>sessionStorage.getItem("portal_admin_token")||"");
  const [admin,setAdmin]=useState(()=>isAdminPath && Boolean(sessionStorage.getItem("portal_admin_token")));
  function login(t){sessionStorage.setItem("portal_admin_token",t);setToken(t);setAdmin(true);}
  function logout(){sessionStorage.removeItem("portal_admin_token");setToken("");setAdmin(false);window.history.replaceState({}, "", "/");}
  return <>{isAdminPath ? <><Header/>{admin?<Admin token={token} onLogout={logout}/>:<Login onLogin={login}/>}</> : <SearchPage/>}
    <footer><span>© {new Date().getFullYear()} · {title}</span><span>Portal independiente de gestión documental</span></footer></>;
}


export default App;
