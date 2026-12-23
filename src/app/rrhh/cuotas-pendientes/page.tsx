'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabaseClient'

type Tipo = 'PRESTAMO' | 'VENTA_EMPLEADO'
type Empleado = { id: number; codigo: string; nombre_completo: string; estado: string }
type Periodo = { id: number; anio: number; mes: number; quincena: number; fecha_inicio: string; fecha_fin: string; estado: string }
type Saldo = { tipo: Tipo; cuota_id: number; deuda_id: number; empleado_id: number; periodo_origen_id: number | null; estado_cuota: string; estado_deuda: string; monto_original: number; abonado_con_traza: number; saldo_matematico: number; saldo_habilitado: number; clasificacion: string }
type CuotaBase = { id: number; numero_cuota: number; periodo_id: number | null; aplicado_en?: string | null; pago_venta_id?: number | null; aplicado_monto_ventas?: number | null; aplicado_monto_granja?: number | null }
type Elegible = { tipo: Tipo; cuota_id: number; empleado_id: number; monto: number; periodo_origen_id: number | null; origen_fecha_inicio: string | null }
type Ficha = { empleado_id: number; estado: string }
type Fila = { saldo: Saldo; empleado: Empleado; origen?: Periodo; numero: number; porCobrar: number; habilitada: boolean; motivo: string }

const key = (tipo: Tipo, id: number) => `${tipo}:${Number(id)}`
const centavos = (v: unknown) => Math.round(Number(v) * 100)
const dinero = (c: number) => `Q${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const etiqueta = (p?: Periodo) => p ? `${p.anio}-${String(p.mes).padStart(2, '0')} Q${p.quincena}` : 'Sin período'
const hoyGT = () => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Guatemala', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  return ['year','month','day'].map(k => parts.find(p => p.type === k)?.value).join('-')
}
const normalizar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

async function paginas<T>(obtener: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, nombre: string): Promise<T[]> {
  const filas: T[] = []
  for (let desde = 0; desde < 100000; desde += 500) {
    const { data, error } = await obtener(desde, desde + 499)
    if (error) throw new Error(`${nombre}: ${error.message}`)
    if (!data) throw new Error(`${nombre}: respuesta incompleta.`)
    filas.push(...data)
    if (data.length < 500) return filas
  }
  throw new Error(`${nombre}: límite de seguridad alcanzado; no se muestran totales parciales.`)
}

export default function CuotasPendientesPage() {
  const [periodos, setPeriodos] = useState<Periodo[]>([])
  const [filas, setFilas] = useState<Fila[]>([])
  const [periodoId, setPeriodoId] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [tipo, setTipo] = useState('TODOS')
  const [estadoEmpleado, setEstadoEmpleado] = useState('ACTIVO')
  const [vista, setVista] = useState('PENDIENTES')
  const [revision, setRevision] = useState(0)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [consulta, setConsulta] = useState<{ periodoId: string; montos: Map<string, number>; revision: number } | null>(null)
  const [errorPeriodo, setErrorPeriodo] = useState('')

  useEffect(() => {
    let activo = true
    async function cargar() {
      setCargando(true); setError(''); setConsulta(null)
      try {
        const [emps, pers, saldos, prestamos, ventas] = await Promise.all([
          paginas<Empleado>((a,b) => supabase.from('rrhh_empleados').select('id,codigo,nombre_completo,estado').order('id').range(a,b), 'Empleados'),
          paginas<Periodo>((a,b) => supabase.from('rrhh_periodos_planilla').select('id,anio,mes,quincena,fecha_inicio,fecha_fin,estado').order('fecha_inicio').order('id').range(a,b), 'Períodos'),
          paginas<Saldo>((a,b) => supabase.rpc('rrhh_cuotas_saldos_control').eq('estado_cuota','PENDIENTE').order('tipo').order('cuota_id').range(a,b), 'Saldos'),
          paginas<CuotaBase>((a,b) => supabase.from('rrhh_prestamo_cuotas').select('id,numero_cuota,periodo_id').eq('estado','PENDIENTE').order('id').range(a,b), 'Cuotas de préstamos'),
          paginas<CuotaBase>((a,b) => supabase.from('rrhh_descuentos_ventas_cuotas').select('id,numero_cuota,periodo_id,aplicado_en,pago_venta_id,aplicado_monto_ventas,aplicado_monto_granja').eq('estado','PENDIENTE').order('id').range(a,b), 'Cuotas de ventas'),
        ])
        const em = new Map(emps.map(e => [Number(e.id),e]))
        const pe = new Map(pers.map(p => [Number(p.id),p]))
        const base = new Map<string, CuotaBase>([...prestamos.map(c => [key('PRESTAMO',c.id),c] as const), ...ventas.map(c => [key('VENTA_EMPLEADO',c.id),c] as const)])
        if (saldos.length !== base.size || new Set(saldos.map(s => key(s.tipo,s.cuota_id))).size !== base.size) throw new Error('La consulta de saldos está incompleta. Actualiza antes de consultar.')
        const rows = saldos.map((s): Fila => {
          const b = base.get(key(s.tipo,s.cuota_id)); const empleado = em.get(Number(s.empleado_id))
          const origen = s.periodo_origen_id == null ? undefined : pe.get(Number(s.periodo_origen_id))
          if (!b || !empleado || (s.periodo_origen_id != null && !origen)) throw new Error('No coinciden las cuotas, empleados o períodos. Actualiza.')
          const saldo = centavos(s.saldo_habilitado), original = centavos(s.monto_original), abonado = centavos(s.abonado_con_traza)
          if (![saldo,original,abonado].every(Number.isSafeInteger)) throw new Error('Se recibió un importe inválido.')
          const ventaConEvidencia = s.tipo === 'VENTA_EMPLEADO' && Boolean(b.aplicado_en || b.pago_venta_id || Number(b.aplicado_monto_ventas) || Number(b.aplicado_monto_granja) || abonado)
          const habilitada = saldo > 0 && !ventaConEvidencia && Boolean(origen)
          return { saldo:s, empleado, origen, numero:b.numero_cuota, porCobrar:habilitada ? saldo : 0, habilitada,
            motivo: !origen ? 'Sin quincena asignada' : ventaConEvidencia ? 'Movimiento de venta por verificar' : saldo <= 0 ? 'No habilitada para cobro' : '' }
        })
        if (!activo) return
        setFilas(rows); setPeriodos(pers)
        setPeriodoId(prev => {
          if (pers.some(p => String(p.id) === prev)) return prev
          const hoy = hoyGT()
          const vigente = pers.find(p => p.estado === 'ABIERTO' && p.fecha_inicio <= hoy && p.fecha_fin >= hoy)
          const siguiente = pers.find(p => p.estado === 'ABIERTO' && p.fecha_inicio >= hoy)
          const ultimo = [...pers].reverse().find(p => p.estado === 'ABIERTO')
          return String((vigente || siguiente || ultimo)?.id ?? '')
        })
      } catch (e) { if (activo) { setFilas([]); setError(e instanceof Error ? e.message : 'No se pudo cargar la información.') } }
      finally { if (activo) setCargando(false) }
    }
    void cargar()
    return () => { activo = false }
  }, [revision])

  const periodo = periodos.find(p => String(p.id) === periodoId)
  const periodoAbierto = periodo?.estado === 'ABIERTO'
  const periodoConsulta = periodo ? `${periodo.anio}:${periodo.mes}:${periodo.quincena}` : ''
  useEffect(() => {
    let activo = true
    setConsulta(null); setErrorPeriodo('')
    if (cargando || error || !periodoId || !periodoConsulta || !periodoAbierto) return
    const [anio,mes,quincena] = periodoConsulta.split(':').map(Number)
    async function cargarElegibles() {
      try {
        const [elegibles, fichas] = await Promise.all([
          paginas<Elegible>((a,b) => supabase.rpc('rrhh_cuotas_auto_elegibles',{p_anio:anio,p_mes:mes,p_quincena:quincena}).order('tipo').order('cuota_id').range(a,b), 'Cuotas de la quincena'),
          paginas<Ficha>((a,b) => supabase.from('rrhh_planilla_empleado').select('empleado_id,estado').eq('periodo_id',Number(periodoId)).order('id').range(a,b), 'Fichas de la quincena'),
        ])
        const cerradas = new Set(fichas.filter(f => f.estado !== 'PENDIENTE').map(f => Number(f.empleado_id)))
        const montos = new Map<string,number>()
        for (const c of elegibles) {
          if (c.periodo_origen_id == null || !c.origen_fecha_inicio || cerradas.has(Number(c.empleado_id))) continue
          const monto = centavos(c.monto)
          if (!Number.isSafeInteger(monto) || monto <= 0) throw new Error('Importe de cuota elegible inválido.')
          montos.set(key(c.tipo,c.cuota_id),monto)
        }
        if (activo) setConsulta({periodoId,montos,revision})
      } catch (e) { if (activo) setErrorPeriodo(e instanceof Error ? e.message : 'No se pudo consultar la quincena.') }
    }
    void cargarElegibles()
    return () => { activo = false }
  }, [periodoId, periodoConsulta, periodoAbierto, revision, cargando, error])

  const listo = !cargando && !error && Boolean(consulta && consulta.periodoId === periodoId && consulta.revision === revision && periodoAbierto)
  const montos = listo ? consulta!.montos : null
  const filtradas = useMemo(() => filas.filter(f => {
    const q = normalizar(busqueda)
    return (tipo === 'TODOS' || f.saldo.tipo === tipo) && (estadoEmpleado === 'TODOS' || f.empleado.estado === estadoEmpleado) &&
      (!q || normalizar(`${f.empleado.codigo} ${f.empleado.nombre_completo} ${f.saldo.deuda_id} ${f.saldo.cuota_id}`).includes(q))
  }).sort((a,b) => a.empleado.codigo.localeCompare(b.empleado.codigo,'es',{numeric:true}) || (a.origen?.fecha_inicio || '').localeCompare(b.origen?.fecha_inicio || '') || Number(a.saldo.cuota_id)-Number(b.saldo.cuota_id)), [filas,busqueda,tipo,estadoEmpleado])
  const candidatas = filtradas.filter(f => f.habilitada)
  const montoQuincena = (f: Fila) => f.empleado.estado === 'ACTIVO' && f.habilitada ? montos?.get(key(f.saldo.tipo,f.saldo.cuota_id)) || 0 : 0
  const elegibles = candidatas.filter(f => montoQuincena(f)>0)
  const visibles = vista === 'QUINCENA' ? elegibles : vista === 'EXCLUIDAS' ? filtradas.filter(f => !f.habilitada) : candidatas
  const total = candidatas.reduce((a,f)=>a+f.porCobrar,0)
  const totalQuincena = elegibles.reduce((a,f)=>a+montoQuincena(f),0)
  const datosListos = !cargando && !error
  const input = 'border rounded px-3 py-2 bg-white w-full'

  return <main className="mx-auto max-w-6xl p-4 text-sm text-slate-900">
    <header className="flex flex-wrap items-center justify-between gap-3 mb-4">
      <div className="flex items-center gap-3"><img src="/Logo%20Tech%209_Fondo%20Transparente.png" alt="Tech Nine" className="w-12 h-12 object-contain"/><div><h1 className="text-xl font-bold">Recursos Humanos — Cuotas pendientes</h1><p className="text-slate-600">Consulta de saldos y descuentos disponibles por quincena.</p></div></div>
      <div className="flex flex-wrap gap-2"><Link href="/rrhh" className="rounded bg-slate-700 text-white px-3 py-2">Volver a RRHH</Link><Link href="/rrhh/planilla" className="rounded bg-slate-800 text-white px-3 py-2">Ir a Planilla</Link><button disabled={cargando} onClick={()=>{setConsulta(null);setRevision(r=>r+1)}} className="rounded bg-blue-700 text-white px-3 py-2 disabled:opacity-50">Actualizar</button></div>
    </header>
    <section className="border rounded p-3 mb-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      <label>Quincena a consultar<select className={input} value={periodoId} onChange={e=>{setConsulta(null);setPeriodoId(e.target.value)}} disabled={cargando}><option value="">Seleccionar quincena</option>{periodos.map(p=><option key={p.id} value={p.id}>{etiqueta(p)} · {p.estado}</option>)}</select></label>
      <label>Empleado o deuda<input className={input} placeholder="Código, nombre o número" value={busqueda} onChange={e=>setBusqueda(e.target.value)}/></label>
      <label>Tipo<select className={input} value={tipo} onChange={e=>setTipo(e.target.value)}><option value="TODOS">Todos</option><option value="PRESTAMO">Préstamos</option><option value="VENTA_EMPLEADO">Ventas a empleados</option></select></label>
      <label>Estado del empleado<select className={input} value={estadoEmpleado} onChange={e=>setEstadoEmpleado(e.target.value)}><option value="ACTIVO">Activos</option><option value="BAJA">De baja</option><option value="TODOS">Todos</option></select></label>
    </section>
    {error && <p role="alert" className="border border-red-300 bg-red-50 text-red-800 p-3 mb-3 rounded">{error}</p>}
    {errorPeriodo && <p role="alert" className="border border-red-300 bg-red-50 text-red-800 p-3 mb-3 rounded">{errorPeriodo}</p>}
    {datosListos && !periodoAbierto && <p className="mb-3 text-slate-600">Selecciona un período abierto para consultar descuentos disponibles.</p>}
    <section className="grid grid-cols-2 lg:grid-cols-4 gap-2 mb-3">
      {[['Cuotas pendientes',datosListos ? candidatas.length : '—'],['Pendiente por cobrar',datosListos ? dinero(total) : '—'],['Cuotas elegibles',listo ? elegibles.length : '—'],['Disponible en quincena',listo ? dinero(totalQuincena) : '—']].map(([titulo,valor])=><div key={titulo} className="border rounded p-3"><p className="text-xs text-slate-600">{titulo}</p><p className="text-lg font-bold">{valor}</p></div>)}
    </section>
    <p className="text-slate-600 text-xs mb-3">El arrastre es automático y conserva la quincena original. El importe disponible es una referencia antes de elegir abonos parciales en Planilla; no representa un cobro confirmado. Las cuotas no habilitadas no se suman al saldo cobrable. Los empleados de baja no se incluyen en la planilla activa.</p>
    <div className="flex flex-wrap justify-between items-center gap-2 mb-2"><label>Mostrar <select value={vista} onChange={e=>setVista(e.target.value)} className="border rounded p-2 ml-1"><option value="PENDIENTES">Cuotas pendientes</option><option value="QUINCENA">Elegibles en la quincena</option><option value="EXCLUIDAS">Cuotas no habilitadas</option></select></label><span className="text-slate-600">{datosListos && (vista !== 'QUINCENA' || listo) ? `${visibles.length} cuotas` : '—'}</span></div>
    <div className="border rounded overflow-x-auto"><table className="w-full text-left border-collapse"><thead className="bg-slate-200"><tr>{['Empleado','Tipo / deuda','Cuota','Período original','Monto','Abonado','Por cobrar','Disponible en quincena','Situación'].map(t=><th key={t} className="p-2 border-b whitespace-nowrap">{t}</th>)}</tr></thead><tbody>
      {datosListos && (vista !== 'QUINCENA' || listo) && visibles.map(f=>{const s=f.saldo; const disponible=montoQuincena(f); const situacion=!f.habilitada ? f.motivo : f.empleado.estado!=='ACTIVO' ? 'Empleado de baja o inactivo' : !listo ? 'Quincena sin verificar' : disponible>0 ? 'Elegible' : f.origen && periodo && f.origen.fecha_inicio>periodo.fecha_inicio ? 'Programada para después' : 'No elegible en esta quincena'; return <tr key={key(s.tipo,s.cuota_id)} className="border-b align-top"><td className="p-2"><strong>{f.empleado.codigo}</strong><div>{f.empleado.nombre_completo}</div></td><td className="p-2">{s.tipo==='PRESTAMO'?'Préstamo':'Venta'} #{s.deuda_id}</td><td className="p-2">{f.numero}</td><td className="p-2 whitespace-nowrap">{etiqueta(f.origen)}</td><td className="p-2 whitespace-nowrap">{dinero(centavos(s.monto_original))}</td><td className="p-2 whitespace-nowrap">{dinero(centavos(s.abonado_con_traza))}</td><td className="p-2 font-semibold whitespace-nowrap">{f.habilitada?dinero(f.porCobrar):'—'}</td><td className="p-2 whitespace-nowrap">{listo?dinero(disponible):'—'}</td><td className="p-2">{situacion}</td></tr>})}
      {(!datosListos || (vista==='QUINCENA'&&!listo) || visibles.length===0) && <tr><td colSpan={9} className="p-5 text-center text-slate-600">{cargando?'Cargando cuotas…':error?'No se pudo verificar la información.':vista==='QUINCENA'&&!listo?'Quincena sin verificar.':'No hay cuotas con los filtros seleccionados.'}</td></tr>}
    </tbody></table></div>
    <p className="mt-3 text-xs text-slate-600">Para modificar una programación por una razón administrativa, utiliza el detalle de cuotas en <Link className="text-blue-700 underline" href="/rrhh/prestamos">Préstamos</Link> o consulta <Link className="text-blue-700 underline" href="/rrhh/descuentos-ventas">Ventas a empleados</Link>. Esta pantalla no modifica datos.</p>
  </main>
}
