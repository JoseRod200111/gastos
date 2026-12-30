'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { supabase } from '@/lib/supabaseClient'

type Empleado = { id: number; codigo: string; nombre_completo: string }
type Anticipo = { id: number; empleado_id: number; erogacion_id: number | null; fecha: string; monto: number; saldo: number; abonado: number; estado_control: string }
type Abono = { id: number; anticipo_id: number; ficha_id: number; monto: number; fecha_aplicacion: string; registrado_en: string; usuario_id: string | null; origen: string; observaciones: string | null }
type Ficha = { id: number; empleado_id: number; periodo_id: number; fecha_pago: string | null; estado: string }
type Periodo = { id: number; anio: number; mes: number; quincena: number }
type Perfil = { id: string; email: string | null }
const money = (n: number) => `Q${Number(n).toLocaleString('en-US', {minimumFractionDigits:2,maximumFractionDigits:2})}`
const cents = (n: number) => Math.round(Number(n)*100)
const sumMoney = (rows: {monto:number}[]) => rows.reduce((s,r)=>s+cents(r.monto),0)/100
const origenTexto = (origen: string) => origen==='PLANILLA'?'Planilla':origen==='CONCILIACION'?'Conciliación histórica':origen
const fechaTexto = (s: string | null) => s ? s.slice(0,10).split('-').reverse().join('/') : '—'
function fechaHora(s: string) {
  return new Date(s).toLocaleString('es-GT', {timeZone:'America/Guatemala',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
}
async function todos<T>(tabla:string, campos:string): Promise<T[]> {
  const rows: T[] = []
  // Orden estable; sin tope arbitrario de 10,000 registros.
  for (let i=0;;i+=1000) {
    const {data,error} = await supabase.from(tabla).select(campos).order('id',{ascending:true}).range(i,i+999)
    if (error) throw new Error(`Error consultando ${tabla}: ${error.message}`)
    const nuevos = (data ?? []) as unknown as T[]
    rows.push(...nuevos)
    if(nuevos.length<1000) break
  }
  return rows
}

export default function HistorialAnticiposPage() {
  const [empleados,setEmpleados]=useState<Empleado[]>([])
  const [anticipos,setAnticipos]=useState<Anticipo[]>([])
  const [abonos,setAbonos]=useState<Abono[]>([])
  const [fichas,setFichas]=useState<Ficha[]>([])
  const [periodos,setPeriodos]=useState<Periodo[]>([])
  const [perfiles,setPerfiles]=useState<Perfil[]>([])
  const [busqueda,setBusqueda]=useState('')
  const [desde,setDesde]=useState('')
  const [hasta,setHasta]=useState('')
  const [origen,setOrigen]=useState('TODOS')
  const [mensaje,setMensaje]=useState('')
  const [cargando,setCargando]=useState(true)
  const [errorCarga,setErrorCarga]=useState('')
  const [pdf,setPdf]=useState(false)

  const cargar=useCallback(async()=>{
    setCargando(true);setMensaje('');setErrorCarga('')
    try {
      const [e,a,m,f,p,u]=await Promise.all([
        todos<Empleado>('rrhh_empleados','id,codigo,nombre_completo'),
        todos<Anticipo>('rrhh_v_anticipos_control','id,empleado_id,erogacion_id,fecha,monto,saldo,abonado,estado_control'),
        todos<Abono>('rrhh_anticipo_aplicaciones','id,anticipo_id,ficha_id,monto,fecha_aplicacion,registrado_en,usuario_id,origen,observaciones'),
        todos<Ficha>('rrhh_planilla_empleado','id,empleado_id,periodo_id,fecha_pago,estado'),
        todos<Periodo>('rrhh_periodos_planilla','id,anio,mes,quincena'),
        todos<Perfil>('profiles','id,email'),
      ])
      setEmpleados(e);setAnticipos(a);setAbonos(m)
      setFichas(f);setPeriodos(p);setPerfiles(u)
    } catch (err) {setErrorCarga(err instanceof Error?err.message:'Error cargando movimientos.')} finally {setCargando(false)}
  },[])
  useEffect(()=>{void cargar()},[cargar])
  const empMap=useMemo(()=>new Map(empleados.map(e=>[e.id,e])),[empleados])
  const antMap=useMemo(()=>new Map(anticipos.map(a=>[a.id,a])),[anticipos])
  const fichaMap=useMemo(()=>new Map(fichas.map(f=>[f.id,f])),[fichas])
  const periodoMap=useMemo(()=>new Map(periodos.map(p=>[p.id,p])),[periodos])
  const perfilMap=useMemo(()=>new Map(perfiles.map(p=>[p.id,p.email||p.id])),[perfiles])
  const movimientosValidos=useMemo(()=>abonos.filter(ab=>{
    const ant=antMap.get(ab.anticipo_id)
    const ficha=fichaMap.get(ab.ficha_id)
    return Boolean(ant && ficha && empMap.has(ant.empleado_id) && ficha.estado==='PAGADO' && ficha.empleado_id===ant.empleado_id && ficha.fecha_pago && ab.fecha_aplicacion===ficha.fecha_pago && Number.isFinite(Number(ab.monto)) && Number(ab.monto)>0)
  }),[abonos,antMap,fichaMap,empMap])
  const excluidos=abonos.length-movimientosValidos.length
  const rangoInvalido=Boolean(desde&&hasta&&desde>hasta)
  const filas=useMemo(()=>movimientosValidos.map(ab=>{
    const ant=antMap.get(ab.anticipo_id)
    const emp=ant?empMap.get(ant.empleado_id):undefined
    const ficha=fichaMap.get(ab.ficha_id)
    const periodo=ficha?periodoMap.get(ficha.periodo_id):undefined
    return { ...ab,empleado:`${emp?.codigo||'N/A'} - ${emp?.nombre_completo||'No encontrado'}`,anticipo:ant,
      periodo:periodo?`${periodo.anio}-${String(periodo.mes).padStart(2,'0')} Q${periodo.quincena}`:'—',
      usuario:ab.usuario_id?perfilMap.get(ab.usuario_id)||ab.usuario_id:'No identificado (SQL o conciliación)',
    }
  }).filter(r=>{
    const q=busqueda.trim().toLowerCase()
    const texto=`${r.empleado} ${r.anticipo_id} ${r.anticipo?.erogacion_id||''} ${r.ficha_id} ${r.usuario} ${r.observaciones||''}`.toLowerCase()
    return (!q||texto.includes(q))&&(!desde||r.fecha_aplicacion>=desde)&&(!hasta||r.fecha_aplicacion<=hasta)&&(origen==='TODOS'||r.origen===origen)
  }).sort((a,b)=>b.fecha_aplicacion.localeCompare(a.fecha_aplicacion)||b.registrado_en.localeCompare(a.registrado_en)||b.id-a.id),[movimientosValidos,antMap,empMap,fichaMap,periodoMap,perfilMap,busqueda,desde,hasta,origen])
  const total=sumMoney(filas)
  const totalPlanilla=sumMoney(filas.filter(r=>r.origen==='PLANILLA'))
  const totalConciliacion=sumMoney(filas.filter(r=>r.origen==='CONCILIACION'))
  const disponible=!cargando&&!errorCarga&&!rangoInvalido
  const mostrarMonto=(n:number)=>disponible?money(n):'—'
  const limpiar=()=>{setBusqueda('');setDesde('');setHasta('');setOrigen('TODOS')}
  const generar=async()=>{
    if(!disponible||!filas.length)return
    setPdf(true)
    try{
      const doc=new jsPDF({orientation:'landscape',unit:'mm',format:'letter'})
      doc.setFontSize(14);doc.text('Abonos de anticipos',14,16)
      doc.setFontSize(9)
      const filtros=doc.splitTextToSize(`Búsqueda: ${busqueda||'Todos'} | Desde: ${fechaTexto(desde)} | Hasta: ${fechaTexto(hasta)} | Origen: ${origenTexto(origen)}`,250)
      doc.text(filtros,14,23)
      const y=23+filtros.length*4
      doc.text(`Abonos registrados: ${money(total)} | Planilla: ${money(totalPlanilla)} | Conciliación: ${money(totalConciliacion)} | Registros: ${filas.length}`,14,y)
      if(excluidos)doc.text(`Movimientos excluidos por inconsistencia de respaldo: ${excluidos}`,14,y+5)
      autoTable(doc,{startY:y+(excluidos?11:6),head:[['Fecha aplicada','Registro (Guatemala)','Empleado','Anticipo / Erog.','Monto original','Abono','Saldo actual','Ficha / período','Origen / Usuario']],
        body:filas.map(r=>[fechaTexto(r.fecha_aplicacion),fechaHora(r.registrado_en),r.empleado,`#${r.anticipo_id} / ${r.anticipo?.erogacion_id?'E'+r.anticipo.erogacion_id:'RRHH'}`,r.anticipo?money(r.anticipo.monto):'—',money(r.monto),r.anticipo?money(r.anticipo.saldo):'—',`#${r.ficha_id} ${r.periodo}`,`${origenTexto(r.origen)} · ${r.usuario}`]),
        rowPageBreak:'avoid',styles:{fontSize:7},headStyles:{fillColor:[30,41,59]}})
      doc.save(`abonos_anticipos_detallados_${new Date().toISOString().slice(0,10)}.pdf`)
    } catch(err){setMensaje(err instanceof Error?err.message:'Error PDF.')} finally{setPdf(false)}
  }
  return <main className="max-w-7xl mx-auto p-6">
    <h1 className="text-2xl font-bold">Abonos de anticipos</h1>
    <p className="text-sm text-gray-600 my-2">Consulta de abonos registrados en fichas pagadas. La fecha de aplicación y la fecha de registro son datos distintos.</p>
    <div className="flex flex-wrap gap-2 my-4"><Link href="/rrhh" className="p-2 bg-slate-700 text-white rounded">Volver a RRHH</Link><Link href="/rrhh/anticipos" className="p-2 bg-orange-600 text-white rounded">Control de anticipos</Link><button onClick={cargar} disabled={cargando} className="bg-blue-600 text-white px-3 rounded">{cargando?'Cargando...':'Recargar'}</button><button onClick={generar} disabled={pdf||!disponible||!filas.length} className="bg-green-700 text-white px-3 rounded disabled:opacity-50">{pdf?'Generando...':'Reporte PDF'}</button></div>
    {mensaje&&<p role="alert" className="border p-3 my-3">{mensaje}</p>}
    {errorCarga&&<p role="alert" className="border border-red-600 text-red-700 p-3 my-3">No se pudo cargar el reporte: {errorCarga}. Presiona Recargar.</p>}
    {!cargando&&!errorCarga&&excluidos>0&&<p role="alert" className="border p-3 my-3">{excluidos} movimiento(s) no tienen un respaldo de planilla consistente y no se incluyen en los totales.</p>}
    <div className="grid md:grid-cols-4 gap-3 border rounded p-4 mb-3">
      <label className="text-sm">Empleado, código, ID, erogación o usuario<input className="border p-2 block w-full" value={busqueda} onChange={e=>setBusqueda(e.target.value)} placeholder="TC022, 1853..."/></label>
      <label className="text-sm">Abono desde<input type="date" className="border p-2 block w-full" value={desde} onChange={e=>setDesde(e.target.value)}/></label>
      <label className="text-sm">Abono hasta<input type="date" className="border p-2 block w-full" value={hasta} onChange={e=>setHasta(e.target.value)}/></label>
      <label className="text-sm">Origen<select className="border p-2 block w-full" value={origen} onChange={e=>setOrigen(e.target.value)}><option value="TODOS">Todos</option><option value="PLANILLA">Planilla</option><option value="CONCILIACION">Conciliación histórica</option></select></label>
      <div className="md:col-span-4"><button onClick={limpiar} className="bg-slate-500 text-white rounded px-3 py-2">Limpiar filtros</button></div>
    </div>
    {rangoInvalido&&<p role="alert" className="text-red-700 mb-3">La fecha inicial no puede ser posterior a la fecha final.</p>}
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 my-3">
      <div className="border rounded p-3"><div className="text-xs">Movimientos</div><b>{disponible?filas.length:'—'}</b></div>
      <div className="border rounded p-3"><div className="text-xs">Abonos registrados</div><b className="text-green-700">{mostrarMonto(total)}</b></div>
      <div className="border rounded p-3"><div className="text-xs">Por planilla</div><b>{mostrarMonto(totalPlanilla)}</b></div>
      <div className="border rounded p-3"><div className="text-xs">Por conciliación</div><b>{mostrarMonto(totalConciliacion)}</b></div>
    </div>
    <p className="text-xs text-gray-600 mb-3">Los totales corresponden a los movimientos filtrados. El saldo de cada anticipo es su saldo actual, no el saldo a la fecha del abono.</p>
    <div className="overflow-x-auto border rounded"><table className="w-full border-collapse text-sm"><thead className="bg-slate-200"><tr>{['Fecha aplicada','Fecha/hora registro GT','Empleado','Anticipo / Erogación','Monto original','Abono','Saldo actual','Ficha / período','Usuario','Origen / Observaciones'].map(h=><th key={h} className="border p-2 text-left">{h}</th>)}</tr></thead><tbody>
      {disponible&&filas.map(r=><tr key={r.id}><td className="border p-2">{fechaTexto(r.fecha_aplicacion)}</td><td className="border p-2">{fechaHora(r.registrado_en)}</td><td className="border p-2">{r.empleado}</td><td className="border p-2">#{r.anticipo_id}<div className="text-gray-500">{r.anticipo?.erogacion_id?`Erogación #${r.anticipo.erogacion_id}`:'Registrado en RRHH'}</div></td><td className="border p-2 text-right">{r.anticipo?money(r.anticipo.monto):'—'}</td><td className="border p-2 text-right font-semibold">{money(r.monto)}</td><td className="border p-2 text-right">{r.anticipo?money(r.anticipo.saldo):'—'}</td><td className="border p-2">#{r.ficha_id} · {r.periodo}</td><td className="border p-2">{r.usuario}</td><td className="border p-2">{origenTexto(r.origen)}<div className="text-gray-500">{r.observaciones||'—'}</div></td></tr>)}
      {cargando&&<tr><td colSpan={10} className="text-center p-5">Cargando movimientos…</td></tr>}
      {disponible&&!filas.length&&<tr><td colSpan={10} className="text-center p-5">No existen movimientos de abono que coincidan con el filtro. Consulta Control de anticipos para ver deudas sin pagos.</td></tr>}
    </tbody></table></div>
  </main>
}
