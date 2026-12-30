'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabaseClient'

const RRHH_LOGO_URL = '/Logo%20Tech%209_Fondo%20Transparente.png'
type Origen = 'VENTAS' | 'GRANJA_CERDOS'
type Empleado = { id: number; codigo: string; nombre_completo: string; cliente_id: number | null; estado: string }
type Periodo = { id: number; anio: number; mes: number; quincena: number; fecha_inicio: string; fecha_fin: string; estado: string }
type Saldo = { cliente_id: number; cliente: string; saldo_ventas: number; saldo_granja: number }
type Descuento = { id: number; empleado_id: number; cliente_id: number | null; modulo: Origen | 'MANUAL'; fecha: string; monto_total: number; numero_cuotas: number; estado: 'PENDIENTE' | 'APLICADO' | 'ANULADO'; observaciones: string | null }
type Cuota = { id: number; descuento_id: number; numero_cuota: number; periodo_id: number | null; monto: number; estado: 'PENDIENTE' | 'APLICADA' | 'ANULADA'; aplicado_en: string | null; pago_venta_id: number | null; aplicado_monto_ventas: number | null; aplicado_monto_granja: number | null }
type Control = { cuota_id: number; deuda_id: number; abonado_con_traza: number; saldo_habilitado: number; clasificacion: string }
type Datos = { empleados: Empleado[]; periodos: Periodo[]; saldos: Saldo[]; descuentos: Descuento[]; cuotas: Cuota[]; control: Control[] }
type Formulario = { empleado_id: string; modulo: Origen; fecha: string; monto_total: string; numero_cuotas: string; anio: string; mes: string; quincena: string; observaciones: string }
const numero = (v: unknown) => Number.isFinite(Number(v)) ? Number(v) : 0
const centavos = (v: unknown) => Math.round(numero(v) * 100)
const dinero = (v: unknown) => `Q${numero(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const formatoOrigen = (v: Descuento['modulo']) => v === 'VENTAS' ? 'Ventas regulares' : v === 'GRANJA_CERDOS' ? 'Ventas de cerdos' : 'Manual (anterior)'
const formatoPeriodo = (v?: Periodo) => v ? `${v.anio}-${String(v.mes).padStart(2, '0')} Q${v.quincena}` : 'Sin período'
function fechaGT() {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Guatemala', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const part = (t: string) => parts.find(p => p.type === t)?.value || ''
  return `${part('year')}-${part('month')}-${part('day')}`
}
function formularioInicial(empleado_id = ''): Formulario {
  const fecha = fechaGT()
  const [anioActual, mesActual, dia] = fecha.split('-').map(Number)
  let anio = anioActual
  let mes = mesActual
  let quincena = dia <= 15 ? 1 : 2
  // El calendario de planilla usa 15/30; el día 31 comienza en el siguiente período disponible.
  if (dia === 31) { quincena = 1; if (mes === 12) { mes = 1; anio++ } else mes++ }
  return { empleado_id, modulo: 'VENTAS', fecha, monto_total: '', numero_cuotas: '1', anio: String(anio), mes: String(mes), quincena: String(quincena), observaciones: '' }
}
const errorTexto = (e: unknown) => e instanceof Error ? e.message : 'No se pudo completar la operación.'
// No presentar una consulta truncada como si fuera el saldo completo.
async function todas<T>(nombre: string, consulta: (inicio: number, fin: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<T[]> {
  const salida: T[] = []
  const tam = 500
  for (let inicio = 0; ; inicio += tam) {
    const r = await consulta(inicio, inicio + tam - 1)
    if (r.error) throw new Error(`${nombre}: ${r.error.message}`)
    if (!r.data) throw new Error(`${nombre}: no se recibió información.`)
    salida.push(...r.data as T[])
    if (r.data.length < tam) return salida
  }
}
function tieneEvidencia(c: Cuota) {
  return Boolean(c.aplicado_en || c.pago_venta_id || numero(c.aplicado_monto_ventas) || numero(c.aplicado_monto_granja))
}

export default function RrhhDescuentosVentasPage() {
  const [datos, setDatos] = useState<Datos | null>(null)
  const [form, setForm] = useState<Formulario>(formularioInicial)
  const [busqueda, setBusqueda] = useState('')
  const [estadoFiltro, setEstadoFiltro] = useState('PENDIENTE')
  const [origenFiltro, setOrigenFiltro] = useState('TODOS')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [exito, setExito] = useState('')
  const bloqueo = useRef(false)
  const solicitudes = useRef(new Map<string, string>())
  const inicializado = useRef(false)

  const cargar = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [empleados, periodos, saldos, descuentos, cuotas, control] = await Promise.all([
        todas<Empleado>('Empleados', (a,b) => supabase.from('rrhh_empleados').select('id,codigo,nombre_completo,cliente_id,estado').order('id').range(a,b)),
        todas<Periodo>('Períodos', (a,b) => supabase.from('rrhh_periodos_planilla').select('id,anio,mes,quincena,fecha_inicio,fecha_fin,estado').order('id').range(a,b)),
        todas<Saldo>('Saldos de clientes', (a,b) => supabase.from('rrhh_v_cliente_saldo_total').select('cliente_id,cliente,saldo_ventas,saldo_granja').order('cliente_id').range(a,b)),
        todas<Descuento>('Descuentos', (a,b) => supabase.from('rrhh_descuentos_ventas').select('id,empleado_id,cliente_id,modulo,fecha,monto_total,numero_cuotas,estado,observaciones').order('id').range(a,b)),
        todas<Cuota>('Cuotas', (a,b) => supabase.from('rrhh_descuentos_ventas_cuotas').select('id,descuento_id,numero_cuota,periodo_id,monto,estado,aplicado_en,pago_venta_id,aplicado_monto_ventas,aplicado_monto_granja').order('id').range(a,b)),
        todas<Control>('Control de cuotas', (a,b) => supabase.rpc('rrhh_cuotas_saldos_control').eq('tipo','VENTA_EMPLEADO').order('cuota_id').range(a,b)),
      ])
      const cm = new Map(control.map(c => [Number(c.cuota_id), c]))
      if (cuotas.some(c => !cm.has(Number(c.id)) || Number(cm.get(Number(c.id))?.deuda_id) !== Number(c.descuento_id))) {
        throw new Error('El control de saldos no coincide con las cuotas registradas. Recarga la página; no se mostrarán importes incompletos.')
      }
      setDatos({ empleados, periodos, saldos, descuentos, cuotas, control })
      if (!inicializado.current) {
        inicializado.current = true
        const id = new URLSearchParams(window.location.search).get('empleado') || ''
        if (empleados.some(e => String(e.id) === id && e.estado === 'ACTIVO' && e.cliente_id != null)) setForm(formularioInicial(id))
      }
    } catch (e) {
      setDatos(null)
      setError(errorTexto(e))
    } finally { setLoading(false) }
  }, [])
  useEffect(() => { void cargar() }, [cargar])

  const empleados = datos?.empleados || []
  const seleccionado = empleados.find(e => String(e.id) === form.empleado_id)
  const saldo = seleccionado?.cliente_id != null ? datos?.saldos.find(s => Number(s.cliente_id) === Number(seleccionado.cliente_id)) : undefined
  const vinculoDuplicado = Boolean(seleccionado?.cliente_id != null && empleados.some(e => e.id !== seleccionado.id && e.cliente_id === seleccionado.cliente_id))
  const cuotasPorPlan = useMemo(() => {
    const m = new Map<number, Cuota[]>()
    for (const c of datos?.cuotas || []) { const id = Number(c.descuento_id); const a = m.get(id) || []; a.push(c); m.set(id,a) }
    for (const a of m.values()) a.sort((x,y) => x.numero_cuota-y.numero_cuota)
    return m
  }, [datos])
  const controlMap = useMemo(() => new Map((datos?.control || []).map(c => [Number(c.cuota_id), c])), [datos])
  const empMap = useMemo(() => new Map((datos?.empleados || []).map(e => [Number(e.id),e])), [datos])
  const perMap = useMemo(() => new Map((datos?.periodos || []).map(p => [Number(p.id),p])), [datos])
  const clienteMap = useMemo(() => new Map((datos?.saldos || []).map(s => [Number(s.cliente_id),s])), [datos])
  const importeOrigen = (origen: Origen) => {
    const deuda = centavos(origen === 'VENTAS' ? saldo?.saldo_ventas : saldo?.saldo_granja)
    const reservado = (datos?.descuentos || []).filter(d => d.cliente_id != null && Number(d.cliente_id) === Number(seleccionado?.cliente_id) && d.modulo === origen && d.estado === 'PENDIENTE')
      .reduce((sum,d) => sum + (cuotasPorPlan.get(Number(d.id)) || []).filter(c => c.estado === 'PENDIENTE').reduce((s,c) => s+centavos(c.monto),0),0)
    return { deuda: deuda/100, reservado: reservado/100, disponible: Math.max(0,deuda-reservado)/100 }
  }
  const disponible = importeOrigen(form.modulo).disponible
  const actualizar = (campo: keyof Formulario, valor: string) => setForm(prev => ({ ...prev, [campo]: valor, ...((campo === 'empleado_id' || campo === 'modulo') ? { monto_total: '' } : {}) }))
  const monto = Number(form.monto_total)
  const nCuotas = Number(form.numero_cuotas)
  const montoValido = Number.isFinite(monto) && monto > 0 && monto <= 100000000 && /^\d+(\.\d{1,2})?$/.test(form.monto_total) && centavos(monto) <= centavos(disponible)
  const cuotasValidas = Number.isInteger(nCuotas) && nCuotas >= 1 && nCuotas <= 120 && centavos(monto) >= nCuotas
  const periodoValido = Number.isInteger(Number(form.anio)) && Number(form.anio) >= 2000 && Number(form.anio) <= 2100 && Number(form.mes) >= 1 && Number(form.mes) <= 12 && ['1','2'].includes(form.quincena)
  const puedeGuardar = Boolean(periodoValido && datos && !loading && !saving && seleccionado?.estado === 'ACTIVO' && saldo && !vinculoDuplicado && montoValido && cuotasValidas && form.fecha && form.fecha <= fechaGT())
  const base = cuotasValidas ? Math.floor(centavos(monto)/nCuotas) : 0
  const ultima = cuotasValidas ? centavos(monto)-base*(nCuotas-1) : 0

  const filas = (datos?.descuentos || []).filter(d => {
    const e = empMap.get(Number(d.empleado_id))
    const s = d.cliente_id == null ? undefined : clienteMap.get(Number(d.cliente_id))
    return (estadoFiltro === 'TODOS' || d.estado === estadoFiltro) && (origenFiltro === 'TODOS' || d.modulo === origenFiltro)
      && `${e?.codigo || ''} ${e?.nombre_completo || ''} ${s?.cliente || ''} #${d.id} ${d.observaciones || ''}`.toLowerCase().includes(busqueda.trim().toLowerCase())
  }).sort((a,b) => b.fecha.localeCompare(a.fecha) || b.id-a.id)
  const resumenPlan = (d: Descuento) => {
    const cuotas = cuotasPorPlan.get(Number(d.id)) || []
    let pendiente = 0, cobrado = 0, protegido = 0
    for (const c of cuotas) {
      const ctrl = controlMap.get(Number(c.id))
      if (!ctrl) continue
      const abono = Math.max(0, centavos(ctrl.abonado_con_traza))
      cobrado += abono
      if (c.estado === 'PENDIENTE' && d.estado === 'PENDIENTE') {
        const habilitado = !tieneEvidencia(c) && c.periodo_id != null ? Math.max(0,centavos(ctrl.saldo_habilitado)) : 0
        pendiente += habilitado
        protegido += Math.max(0,centavos(c.monto)-abono-habilitado)
      }
    }
    return { pendiente: pendiente/100, cobrado: cobrado/100, protegido: protegido/100 }
  }
  const resumen = filas.reduce((a,d) => { const r = resumenPlan(d); return { original: a.original+centavos(d.monto_total), pendiente: a.pendiente+centavos(r.pendiente), cobrado: a.cobrado+centavos(r.cobrado) } }, { original:0, pendiente:0, cobrado:0 })
  const puedeAnular = (d: Descuento) => {
    const cs = cuotasPorPlan.get(Number(d.id)) || []
    return d.estado === 'PENDIENTE' && cs.length === Number(d.numero_cuotas) && cs.length > 0 && cs.reduce((s,c) => s+centavos(c.monto),0) === centavos(d.monto_total)
      && cs.every(c => { const r = controlMap.get(Number(c.id)); return c.estado === 'PENDIENTE' && c.periodo_id != null && !tieneEvidencia(c) && r?.clasificacion === 'PENDIENTE_SIN_ABONOS' && centavos(r.abonado_con_traza) === 0 && centavos(r.saldo_habilitado) === centavos(c.monto) })
  }

  const guardar = async () => {
    if (!puedeGuardar || bloqueo.current) return
    bloqueo.current = true; setSaving(true); setError(''); setExito('')
    const payload = { p_empleado_id: Number(form.empleado_id), p_modulo: form.modulo, p_fecha: form.fecha, p_monto_total: monto, p_numero_cuotas: nCuotas, p_anio: Number(form.anio), p_mes: Number(form.mes), p_quincena: Number(form.quincena), p_observaciones: form.observaciones.trim() || null }
    const clave = JSON.stringify(payload)
    try {
      let solicitud = solicitudes.current.get(clave)
      if (!solicitud) { solicitud = crypto.randomUUID(); solicitudes.current.set(clave,solicitud) }
      const r = await supabase.rpc('rrhh_crear_descuento_venta_operativo', { ...payload, p_solicitud_id: solicitud })
      if (r.error) throw new Error(r.error.message)
      if (r.data == null) throw new Error('No se recibió confirmación del registro. Reintenta sin cambiar los datos.')
      solicitudes.current.delete(clave)
      setForm(formularioInicial(form.empleado_id))
      setExito(`Descuento #${r.data} registrado. Recarga y guarda la planilla antes de confirmar cualquier pago.`)
      await cargar()
    } catch (e) { setError(errorTexto(e)) }
    finally { bloqueo.current = false; setSaving(false) }
  }
  const anular = async (d: Descuento) => {
    if (!datos || loading || saving || bloqueo.current || !puedeAnular(d)) return
    const motivo = window.prompt(`Motivo para anular el descuento #${d.id} por ${dinero(d.monto_total)}. No se elimina el historial.`)?.trim()
    if (!motivo) return
    bloqueo.current = true; setSaving(true); setError(''); setExito('')
    try {
      const r = await supabase.rpc('rrhh_anular_descuento_venta_operativo', { p_descuento_id: d.id, p_motivo: motivo })
      if (r.error) throw new Error(r.error.message)
      if (r.data == null) throw new Error('No se recibió confirmación de la anulación. Recarga para comprobar el estado.')
      setExito(`Descuento #${d.id} anulado. Recarga y guarda cualquier planilla pendiente afectada.`)
      await cargar()
    } catch (e) { setError(errorTexto(e)) }
    finally { bloqueo.current = false; setSaving(false) }
  }
  const ocupado = loading || saving
  const campo = 'border rounded px-2 py-2 font-normal w-full'
  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
        <div className="flex items-center gap-4"><img src={RRHH_LOGO_URL} alt="Logo Tech Nine" className="h-14" /><div><h1 className="text-2xl font-bold">Recursos Humanos — Descuentos por ventas</h1><p className="text-sm text-slate-600">Programa el cobro en planilla de compras a crédito. No crea otra deuda.</p></div></div>
        <div className="flex gap-2"><Link href="/rrhh/planilla" className="px-3 py-2 rounded bg-blue-700 text-white">Ir a Planilla</Link><Link href="/rrhh" className="px-3 py-2 rounded bg-slate-700 text-white">Volver a RRHH</Link></div>
      </div>
      {error && <div role="alert" className="border border-red-500 rounded p-3 mb-3 text-red-700">{error}</div>}
      {exito && <div role="status" className="border border-emerald-600 rounded p-3 mb-3 text-emerald-800">{exito}</div>}
      <div className="grid gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
        <section className="border rounded p-4 bg-white content-start">
          <h2 className="font-semibold mb-3">Programar descuento</h2>
          <fieldset disabled={ocupado || !datos} className="grid gap-3">
            <label className="grid gap-1 text-sm font-semibold">Empleado<select className={campo} value={form.empleado_id} onChange={e => actualizar('empleado_id',e.target.value)}><option value="">Selecciona empleado</option>{empleados.filter(e => e.estado === 'ACTIVO' && e.cliente_id != null).sort((a,b) => a.nombre_completo.localeCompare(b.nombre_completo)).map(e => <option key={e.id} value={e.id}>{e.codigo} — {e.nombre_completo}</option>)}</select></label>
            {vinculoDuplicado && <p className="text-sm text-red-700">El cliente está vinculado a más de un empleado. Revisa su asociación antes de programar.</p>}
            {seleccionado && !saldo && <p className="text-sm text-red-700">No se encontró el saldo del cliente asociado.</p>}
            <div className="grid grid-cols-2 gap-2">{(['VENTAS','GRANJA_CERDOS'] as const).map(origen => { const s=importeOrigen(origen); return <div key={origen} className="border rounded p-2 text-sm"><div className="font-semibold">{formatoOrigen(origen)}</div><div className="text-xs mt-1">Deuda: {saldo ? dinero(s.deuda) : '—'}</div><div className="text-xs">Programado: {saldo ? dinero(s.reservado) : '—'}</div><div className="font-semibold mt-1">Disponible: {saldo ? dinero(s.disponible) : '—'}</div><button type="button" className="mt-2 w-full rounded bg-blue-600 text-white px-2 py-1 text-xs disabled:bg-slate-300" disabled={!saldo || vinculoDuplicado || s.disponible <= 0} onClick={() => setForm(prev=>({...prev,modulo:origen,monto_total:s.disponible.toFixed(2)}))}>Usar disponible</button></div> })}</div>
            <p className="text-xs text-slate-600">El disponible descuenta las cuotas ya programadas; no es una deuda adicional.</p>
            <div className="grid grid-cols-2 gap-2"><label className="grid gap-1 text-sm font-semibold">Origen<select className={campo} value={form.modulo} onChange={e=>actualizar('modulo',e.target.value)}><option value="VENTAS">Ventas regulares</option><option value="GRANJA_CERDOS">Ventas de cerdos</option></select></label><label className="grid gap-1 text-sm font-semibold">Fecha<input type="date" max={fechaGT()} className={campo} value={form.fecha} onChange={e=>actualizar('fecha',e.target.value)} /></label></div>
            <div className="grid grid-cols-2 gap-2"><label className="grid gap-1 text-sm font-semibold">Monto a descontar<input type="number" min="0.01" step="0.01" max={disponible} className={campo} value={form.monto_total} onChange={e=>actualizar('monto_total',e.target.value)} /></label><label className="grid gap-1 text-sm font-semibold">Número de cuotas<input type="number" min="1" max="120" step="1" className={campo} value={form.numero_cuotas} onChange={e=>actualizar('numero_cuotas',e.target.value)} /></label></div>
            {form.monto_total && !montoValido && <p className="text-xs text-red-700">El monto debe ser positivo y no superar {dinero(disponible)}.</p>}
            {montoValido && cuotasValidas && <p className="text-xs text-slate-700">{nCuotas === 1 ? `Una cuota de ${dinero(ultima/100)}` : `${nCuotas-1} cuota(s) de ${dinero(base/100)} y última de ${dinero(ultima/100)}`}. Total: {dinero(monto)}.</p>}
            <div className="border rounded p-2"><div className="text-sm font-semibold mb-2">Primera quincena de descuento</div><div className="grid grid-cols-3 gap-2"><label className="text-xs">Año<input className={campo} type="number" min="2000" max="2100" value={form.anio} onChange={e=>actualizar('anio',e.target.value)} /></label><label className="text-xs">Mes<select className={campo} value={form.mes} onChange={e=>actualizar('mes',e.target.value)}>{Array.from({length:12},(_,i)=>i+1).map(m=><option key={m} value={m}>{m}</option>)}</select></label><label className="text-xs">Quincena<select className={campo} value={form.quincena} onChange={e=>actualizar('quincena',e.target.value)}><option value="1">1 al 15</option><option value="2">16 al 30</option></select></label></div></div>
            <label className="grid gap-1 text-sm font-semibold">Observaciones<textarea className={`${campo} min-h-20`} value={form.observaciones} onChange={e=>actualizar('observaciones',e.target.value)} /></label>
            <div className="flex gap-2"><button type="button" disabled={!puedeGuardar} onClick={guardar} className="px-3 py-2 rounded bg-emerald-600 text-white disabled:bg-slate-300">{saving?'Procesando…':'Registrar descuento'}</button><button type="button" className="px-3 py-2 rounded bg-slate-200" onClick={()=>{setForm(formularioInicial());setError('');setExito('')}}>Limpiar</button></div>
          </fieldset>
          <p className="text-xs text-slate-600 mt-3">El registro solo programa cuotas. El cobro ocurre al confirmar el pago real de planilla.</p>
        </section>
        <section className="border rounded p-4 bg-white min-w-0">
          <h2 className="font-semibold mb-3">Descuentos registrados</h2>
          <div className="grid sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_115px_135px_auto] gap-2 mb-3"><input className={campo} placeholder="Empleado, código o # descuento" value={busqueda} onChange={e=>setBusqueda(e.target.value)} /><select className={campo} value={estadoFiltro} onChange={e=>setEstadoFiltro(e.target.value)}><option value="PENDIENTE">Pendientes</option><option value="APLICADO">Aplicados</option><option value="ANULADO">Anulados</option><option value="TODOS">Todos</option></select><select className={campo} value={origenFiltro} onChange={e=>setOrigenFiltro(e.target.value)}><option value="TODOS">Todos los orígenes</option><option value="VENTAS">Ventas</option><option value="GRANJA_CERDOS">Granja</option><option value="MANUAL">Manual (anterior)</option></select><button type="button" disabled={ocupado} onClick={()=>{setExito('');void cargar()}} className="px-3 py-2 rounded bg-blue-600 text-white disabled:bg-slate-300">Actualizar</button></div>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-2 mb-3">{[['Registros',String(filas.length)],['Por descontar',dinero(resumen.pendiente/100)],['Abonos en planilla',dinero(resumen.cobrado/100)],['Monto original',dinero(resumen.original/100)]].map(([label,valor])=><div key={label} className="border rounded p-2"><div className="text-xs text-slate-600">{label}</div><div className="font-bold">{datos && !loading ? valor : '—'}</div></div>)}</div>
          <p className="text-xs text-slate-600 mb-3">Por descontar: cuotas habilitadas de los registros mostrados, sujetas a la deuda vigente y a la quincena de pago. No es el saldo total de compras. Los abonos en planilla requieren una aplicación respaldada. El monto original incluye registros anulados si están seleccionados.</p>
          <div className="overflow-x-auto"><table className="w-full border-collapse text-sm"><thead><tr className="bg-slate-200">{['Empleado / fecha','Origen','Monto','Cuotas','Estado','Acciones'].map(t=><th key={t} className="border p-2 text-left">{t}</th>)}</tr></thead><tbody>
          {loading ? <tr><td colSpan={6} className="border p-4 text-center">Cargando…</td></tr> : !datos ? <tr><td colSpan={6} className="border p-4 text-center text-red-700">Información no disponible. Actualiza para reintentar.</td></tr> : filas.length===0 ? <tr><td colSpan={6} className="border p-4 text-center">No hay descuentos con los filtros seleccionados.</td></tr> : filas.map(d=>{ const emp=empMap.get(Number(d.empleado_id)); const cs=cuotasPorPlan.get(Number(d.id))||[]; const r=resumenPlan(d); return <tr key={d.id} className="align-top">
            <td className="border p-2"><b>{emp?.codigo || 'Empleado no disponible'}</b><div>{emp?.nombre_completo || '—'}</div><div className="text-xs text-slate-500">#{d.id} · {d.fecha}{emp?.estado==='BAJA'?' · Baja':''}</div>{d.observaciones && <div className="text-xs text-slate-500 break-words">{d.observaciones}</div>}</td>
            <td className="border p-2">{formatoOrigen(d.modulo)}</td><td className="border p-2 text-right whitespace-nowrap"><b>{dinero(d.monto_total)}</b><div className="text-xs text-red-700">Por descontar: {dinero(r.pendiente)}</div><div className="text-xs text-emerald-700">Abonos: {dinero(r.cobrado)}</div>{r.protegido>0 && <div className="text-xs text-slate-500">Incluye cuotas excluidas del cobro</div>}</td>
            <td className="border p-2"><details><summary className="cursor-pointer whitespace-nowrap">{cs.length} de {d.numero_cuotas}</summary><div className="grid gap-1 mt-1 min-w-36">{cs.map(c=>{const x=controlMap.get(Number(c.id));const situacion=c.estado==='ANULADA'?'Anulada':c.estado==='APLICADA'?(numero(x?.abonado_con_traza)>0?'Aplicada':'Aplicada (registro anterior)'):numero(x?.saldo_habilitado)>0&&!tieneEvidencia(c)&&c.periodo_id!=null?'Pendiente':'Excluida del cobro';return <div key={c.id} className="border-b text-xs pb-1">#{c.numero_cuota} · {formatoPeriodo(c.periodo_id==null?undefined:perMap.get(Number(c.periodo_id)))}<div>{dinero(c.monto)} · {situacion}</div></div>})}</div></details></td>
            <td className="border p-2">{d.estado==='PENDIENTE'?'Pendiente':d.estado==='APLICADO'?'Aplicado':'Anulado'}</td><td className="border p-2 text-center">{puedeAnular(d)?<button type="button" disabled={ocupado} onClick={()=>anular(d)} className="px-2 py-1 rounded bg-orange-600 text-white text-xs disabled:bg-slate-300">Anular</button>:<span className="text-xs text-slate-500">—</span>}</td>
          </tr>})}</tbody></table></div>
        </section>
      </div>
    </div>
  )
}
