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
      const r=await fetch(`${API}/records/search?q=${encodeURIComponent(q.trim())}`);
      const d=await readApiResponse(r);
      setRows(d);
      if(!d.length) setError("No se encontraron coincidencias en este portal.");
    } catch(e) { setError(e.message || "No fue posible completar la consulta."); }
    finally { setBusy(false); }
  }
  return <main className="main public-main">
    <div className="ambient ambient-left" aria-hidden="true">{Array.from({length:6},(_,i)=><img key={`left-${i}`} src="/images/escudo-sucamec.png" alt=""/>)}</div>
    <div className="ambient ambient-right" aria-hidden="true">{Array.from({length:6},(_,i)=><img key={`right-${i}`} src="/images/escudo-sucamec.png" alt=""/>)}</div>
    <section className="public-shell">
      <div className="public-brand" aria-label="Identidad del portal independiente">
        <img className="public-brand-emblem" src="/images/escudo-sucamec.png" alt="Escudo mostrado como referencia visual; portal independiente" />
        <span>VERIFICACIÓN DE DOCUMENTOS EN LÍNEA</span>
      </div>
      {!rows.length && <section className="hero">
        <div className="eyebrow"><span className="pulse"/> ACCESO A DOCUMENTOS REGISTRADOS</div>
        <h1>INGRESO AL SISTEMA SEL<br/><em>en línea</em></h1>
        <p>Ingrese los datos requeridos para realizar la consulta y verificar la información del documento registrado en nuestra plataforma digital.</p>
        <div className="inner-consult">
          <div className="inner-title">CONSULTA DOCUMENTAL</div>
          <form className="searchbox searchbox-document" onSubmit={search}>
            <label className="document-type-label" htmlFor="document-type">Tipo de documento</label>
            <select id="document-type" className="document-type-select" value={documentType} onChange={e=>setDocumentType(e.target.value)}>
              <option value="GUIAS">GUÍAS DE TRÁNSITO Y RESOLUCIONES – GEPP</option>
              <option value="DNI">DNI</option>
              <option value="EXPEDIENTE">NÚMERO DE EXPEDIENTE</option>
              <option value="LICENCIA">NÚMERO DE LICENCIA</option>
              <option value="CE">CARNET DE EXTRANJERÍA</option>
            </select>
            <div className="document-query-row">
              <Search size={21}/>
              <input value={q} onChange={e=>setQ(e.target.value)} placeholder={documentType==="DNI"?"Ingresa DNI":documentType==="CE"?"Ingresa número de carnet de extranjería":documentType==="EXPEDIENTE"?"Ingresa número de expediente":documentType==="LICENCIA"?"Ingresa número de licencia":"Ingresa número de guía o resolución"} required minLength={4}/>
              <button disabled={busy}>{busy?"Consultando…":"Consultar"}</button>
            </div>
          </form>
          <div className="privacy"><ShieldCheck size={15}/> Consulta oficial y verificación de documentos registrados en el sistema.</div>
          <div className="consult-help">
            <strong>¿Cómo realizar una consulta?</strong>
            <p>Selecciona el tipo de documento, escribe el número correspondiente y pulsa <b>Consultar</b>. Si existe un registro coincidente, podrás revisar sus datos y abrir el PDF original asociado.</p>
          </div>
        </div>
        <div className="public-actions">
          <div><span className="feature-icon"><FileText/></span><strong>Archivo digital</strong><small>Acceso al PDF original incorporado al registro.</small></div>
          <div><span className="feature-icon"><QrCode/></span><strong>Código QR</strong><small>Acceso directo al archivo digital asociado.</small></div>
          <div><span className="feature-icon"><LockKeyhole/></span><strong>Gestión privada</strong><small>Administración separada mediante acceso protegido.</small></div>
        </div>
      </section>}
    </section>
    {error&&<div className="notice search-notice">{error}</div>}
    {rows.map(r=><Result key={r.id} record={r}/>)}
    {rows.length>0 && <button className="new-search" onClick={()=>{setRows([]);setQ("");setError("");window.scrollTo({top:0,behavior:"smooth"});}}>Nueva consulta</button>}
    <p className="disclaimer">Este es una verificación de documentos en línea. Pertenecep a una entidad pública.</p>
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
  return <section className="result independent-result">
    <div className="result-issuer-brand">
      <img src="/images/logo-sucamec.png" alt="Logotipo de referencia incluido en el documento original" />
      <div>
        
      </div>
    </div>
    <div className="result-banner"><span>RESULTADO DE BÚSQUEDA</span><strong>verificación de registros sucamec</strong></div>
    <div className="result-head">
      <div><span className="eyebrow">DETALLE DEL REGISTRO</span><h2>{r.holderName}</h2><p>N.º de documento: <b>{r.documentNumber}</b></p></div>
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
        <Detail label="Domicilio" value={r.address}/>
        <Detail label="Otros identificadores" value={(r.identifiers || []).filter(x => x !== r.documentNumber && x !== r.dni).join(" · ")}/>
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
    <div className="result-foot"><ShieldCheck size={15}/> información registrada para consulta y verificación documental. revise el PDF adjunto para acceder al documento original.</div>
  </section>;
}
function Detail({label,value}) {
  return <div className="detail"><small>{label}</small><strong>{value||"—"}</strong></div>;
}

function Admin({token,onLogout}) {
  const [rows,setRows]=useState([]);
  const [msg,setMsg]=useState("");
  const [busy,setBusy]=useState(false);
  const [editing,setEditing]=useState("");
  const [extracting,setExtracting]=useState(false);
  const [extractionNote,setExtractionNote]=useState("");
  async function load(){
    const r=await fetch(`${API}/records`,{headers:authHeaders(token)});
    try { setRows(await readApiResponse(r)); }
    catch (e) { setMsg(e.message); if(r.status===401)onLogout(); }
  }
  useEffect(()=>{load();},[]);
  function fillForm(fields={}, identifiers=[]) {
    const form=document.getElementById("record-form");
    if (!form) return;
    for (const [key,value] of Object.entries(fields)) {
      const input=form.elements.namedItem(key);
      if (input && value) input.value=value;
    }
    const ids=form.elements.namedItem("identifiersText");
    if(ids && identifiers.length) ids.value=identifiers.join(", ");
  }
  async function inspectPdf(file) {
    if(!file)return;
    setExtracting(true);setExtractionNote("Analizando el PDF…");
    const body=new FormData();body.append("pdf",file);
    try {
      const r=await fetch(`${API}/records/extract`,{method:"POST",headers:authHeaders(token),body});
      const d=await readApiResponse(r);
      if(d.fields) fillForm(d.fields,d.identifiers||[]);
      setExtractionNote(d.warning || (d.readable ? "Lectura completada. Revisa y corrige los datos antes de guardar." : "No se pudo extraer texto de este PDF."));
    } catch(e) { setExtractionNote(e.message); }
    finally { setExtracting(false); }
  }
  async function submit(e){
    e.preventDefault();const formElement=e.currentTarget;setBusy(true);setMsg("");
    const form=new FormData(formElement);
    const idText=String(form.get("identifiersText")||"");
    form.set("identifiers",JSON.stringify(idText.split(/[,;\n]+/).map(x=>x.trim()).filter(Boolean)));
    form.delete("identifiersText");
    try{
      const url=editing?`${API}/records/${editing}`:`${API}/records`;
      const r=await fetch(url,{method:editing?"PUT":"POST",headers:authHeaders(token),body:form});
      await readApiResponse(r);
      setMsg(editing?"Registro actualizado correctamente.":"Registro guardado correctamente.");
      formElement.reset();setEditing("");setExtractionNote("");await load();
    }catch(e){setMsg(e.message);}finally{setBusy(false);}
  }
  function editRecord(r){
    setEditing(r.id);setMsg("");setExtractionNote("Editando registro. Si seleccionas un PDF nuevo, se reemplazará el archivo anterior.");
    fillForm({
      documentNumber:r.documentNumber,dni:r.dni,holderName:r.holderName,issueDate:r.issueDate,
      renewalDate:r.renewalDate,modality:r.modality,expiryDate:r.expiryDate,
      restriction:r.restriction,address:r.address,documentType:r.documentType,status:r.status
    },r.identifiers||[]);
    document.getElementById("record-form")?.scrollIntoView({behavior:"smooth",block:"start"});
  }
  async function remove(id){
    if(!confirm("¿Eliminar este registro y sus archivos?"))return;
    try { const r=await fetch(`${API}/records/${id}`,{method:"DELETE",headers:authHeaders(token)});await readApiResponse(r);setMsg("Registro eliminado.");load(); }
    catch(e){setMsg(e.message);}
  }
  function cancelEdit(){
    setEditing("");setExtractionNote("");document.getElementById("record-form")?.reset();
  }
  return <main className="admin-main">
    <div className="admin-title"><div><span className="eyebrow">ACCESO PRIVADO</span><h1>Panel de gestión</h1><p>Sube documentos, revisa los datos detectados y administra tus registros.</p></div><button className="ghost" onClick={onLogout}><LogOut size={16}/> Salir</button></div>
    <div className="admin-grid">
      <form id="record-form" className="panel form-panel" onSubmit={submit}>
        <h2><Upload size={19}/> {editing?"Editar registro":"Nuevo registro desde PDF"}</h2>
        <div className="form-grid">
          <label className="wide">PDF original *<input name="pdf" type="file" accept="application/pdf" required={!editing} onChange={e=>inspectPdf(e.target.files?.[0])}/><small>Sube el PDF original. El sistema intentará extraer los datos automáticamente.</small></label>
          {extracting&&<p className="wide muted">Analizando documento…</p>}
          {extractionNote&&<div className="wide notice">{extractionNote}</div>}
          <label>Tipo de documento<select name="documentType" defaultValue="OTRO"><option value="OTRO">Detectar / Otro</option><option value="GUIAS">Guía o resolución</option><option value="DNI">DNI</option><option value="EXPEDIENTE">Expediente</option><option value="LICENCIA">Licencia</option><option value="CE">Carnet de extranjería</option></select></label>
          <label>N.º principal<input name="documentNumber"/></label>
          <label>DNI / C.E.<input name="dni"/></label>
          <label className="wide">Nombre completo del titular<input name="holderName"/></label>
          <label>Fecha de emisión<input name="issueDate" type="date"/></label>
          <label>Fecha de renovación<input name="renewalDate" type="date"/></label>
          <label>Modalidad<input name="modality"/></label>
          <label>Vencimiento<input name="expiryDate" type="date"/></label>
          <label>Restricción<input name="restriction"/></label>
          <label>Estado<select name="status" defaultValue="Registrado"><option>Registrado</option><option>Pendiente</option><option>No vigente</option></select></label>
          <label className="wide">Domicilio / dirección<input name="address"/></label>
          <label className="wide">Otros identificadores de consulta<input name="identifiersText" placeholder="Separados por coma: expediente, licencia, guía, resolución…"/><small>Todos estos números podrán localizar el mismo registro.</small></label>
          <label className="wide">Fotografía asociada (opcional)<input name="photo" type="file" accept="image/*"/><small>La foto se almacena como archivo separado; no se altera el PDF original.</small></label>
        </div>
        <button className="primary full" disabled={busy||extracting}>{busy?(editing?"Actualizando…":"Guardando…"):(editing?"Guardar cambios":"Registrar documento")}</button>
        {editing&&<button type="button" className="ghost full" onClick={cancelEdit}>Cancelar edición</button>}
        {msg&&<div className="notice">{msg}</div>}
      </form>
      <section className="panel"><h2><FileText size={19}/> Registros recientes</h2><div className="record-list">
        {rows.map(r=><div className="record-row" key={r.id}><div><strong>{r.holderName}</strong><small>{r.documentNumber} · {r.identifiers?.join(" / ") || r.dni}</small><div className="record-row-actions"><button type="button" className="ghost" onClick={()=>editRecord(r)}>Editar</button><button type="button" className="icon-btn danger" onClick={()=>remove(r.id)} title="Eliminar"><Trash2 size={17}/></button></div></div></div>)}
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
  return <>{isAdminPath && <Header/>}{isAdminPath ? (admin?<Admin token={token} onLogout={logout}/>:<Login onLogin={login}/>) : <SearchPage/>}
    <footer><span>© {new Date().getFullYear()} · {title}</span><span>verificación de documentos en línea</span></footer></>;
}


export default App;
