'use client'

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { supabase } from '@/lib/supabaseClient'

type Producto = {
  id: number
  nombre: string
  sku: string | null
  unidad: string | null
  control_inventario: boolean
}
type Catalogo = { id: number; nombre: string }
type Venta = {
  id: number
  fecha: string
  cliente_id: number | null
  empresa_id: number | null
  division_id: number | null
  observaciones: string | null
  cliente: string
  nit: string
  empresa: string
  division: string
}
type Linea = {
  id: number
  venta_id: number
  producto_id: number | null
  concepto: string
  cantidad: number
  precio_unitario: number
  importe: number
  forma_pago: string
  documento: string
}
type Movimiento = {
  id: number
  venta_detalle_id: number
  producto_id: number
  tipo: string
  cantidad: number
}
type Filtros = {
  desde: string
  hasta: string
  producto: string
  texto: string
  cliente: string
  empresa: string
  division: string
  ventaId: string
  control: string
}
type Reporte = {
  ventas: Venta[]
  lineas: Linea[]
  movimientos: Movimiento[]
  productos: Producto[]
  existencias: Record<number, number>
  empresas: Catalogo[]
  divisiones: Catalogo[]
}
type FilaProducto = {
  key: string
  id: number | null
  producto: string
  sku: string
  unidad: string
  controla: boolean
  cantidad: number
  total: number
  salidas: number
  existencia: number | null
  lineas: number
  incidencias: number
}

const redondear = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const numero = (n: number) => Number(n || 0).toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dinero = (n: number) => `Q${numero(n)}`
const fechaLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const soloFecha = (v: string) => v ? v.split('-').reverse().join('/') : '—'
const coincide = (a: string, b: string) => a.toLocaleLowerCase('es').includes(b.trim().toLocaleLowerCase('es'))
const normalizar = (s: string) => s.toLocaleLowerCase('es').replace(/\s+/g, ' ').trim()
const hoy = () => fechaLocal(new Date())
function comoRelacion<T>(valor: unknown): T | null {
  if (!valor) return null
  if (Array.isArray(valor)) return (valor[0] || null) as T | null
  return valor as T
}
function errorMensaje(err: unknown) {
  return err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String(err.message) : 'Error inesperado'
}
async function logoData(): Promise<string | null> {
  try {
    const resp = await fetch('/logo.png')
    if (!resp.ok) return null
    const blob = await resp.blob()
    return await new Promise((res) => {
      const lector = new FileReader()
      lector.onload = () => res(String(lector.result))
      lector.onerror = () => res(null)
      lector.readAsDataURL(blob)
    })
  } catch { return null }
}
async function cargarPaginado<T>(crear: () => any): Promise<T[]> {
  const filas: T[] = []
  let inicio = 0
  while (true) {
    const { data, error } = await crear().range(inicio, inicio + 999)
    if (error) throw error
    const lote = (data || []) as T[]
    filas.push(...lote)
    if (lote.length < 1000) return filas
    inicio += 1000
  }
}

export default function ControlDiarioInventarioPage() {
  const [filtros, setFiltros] = useState<Filtros>({
    desde: '', hasta: '', producto: '', texto: '', cliente: '',
    empresa: '', division: '', ventaId: '', control: 'todos',
  })
  const [fechasAplicadas, setFechasAplicadas] = useState({ desde: '', hasta: '' })
  const [inicializado, setInicializado] = useState(false)
  const [datos, setDatos] = useState<Reporte | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [pdfGeneral, setPdfGeneral] = useState(false)
  const [pdfVenta, setPdfVenta] = useState<number | null>(null)
  const [desplegadas, setDesplegadas] = useState<number[]>([])
  const ultimaConsulta = useRef(0)

  const cargar = useCallback(async () => {
    const req = ++ultimaConsulta.current
    setCargando(true)
    setError('')
    // No se cambian ventas, existencias ni movimientos: solo SELECT.
    try {
      if (fechasAplicadas.desde && fechasAplicadas.hasta && fechasAplicadas.desde > fechasAplicadas.hasta) {
        throw new Error('La fecha inicial no puede ser posterior a la final.')
      }
      const [productosRaw, existenciasRaw, empresasRaw, divisionesRaw, ventasRaw] = await Promise.all([
        cargarPaginado<Record<string, unknown>>(() => supabase.from('productos')
          .select('id,nombre,sku,unidad,control_inventario').order('id', { ascending: true })),
        cargarPaginado<Record<string, unknown>>(() => supabase.from('inventario_existencias')
          .select('producto_id,existencia').order('producto_id', { ascending: true })),
        cargarPaginado<Record<string, unknown>>(() => supabase.from('empresas')
          .select('id,nombre').order('id', { ascending: true })),
        cargarPaginado<Record<string, unknown>>(() => supabase.from('divisiones')
          .select('id,nombre').order('id', { ascending: true })),
        cargarPaginado<Record<string, unknown>>(() => {
          let q = supabase.from('ventas')
            .select('id,fecha,cliente_id,empresa_id,division_id,observaciones,clientes(nombre,nit),empresas(nombre),divisiones(nombre)')
            .order('fecha', { ascending: true }).order('id', { ascending: true })
          if (fechasAplicadas.desde) q = q.gte('fecha', fechasAplicadas.desde)
          if (fechasAplicadas.hasta) q = q.lte('fecha', fechasAplicadas.hasta)
          return q
        }),
      ])
      const ventas: Venta[] = ventasRaw.map((r) => {
        const c = comoRelacion<{ nombre: string; nit: string | null }>(r.clientes)
        const e = comoRelacion<{ nombre: string }>(r.empresas)
        const d = comoRelacion<{ nombre: string }>(r.divisiones)
        return {
          id: Number(r.id), fecha: String(r.fecha),
          cliente_id: r.cliente_id == null ? null : Number(r.cliente_id),
          empresa_id: r.empresa_id == null ? null : Number(r.empresa_id),
          division_id: r.division_id == null ? null : Number(r.division_id),
          observaciones: r.observaciones == null ? null : String(r.observaciones),
          cliente: c?.nombre || '—', nit: c?.nit || '—',
          empresa: e?.nombre || '—', division: d?.nombre || '—',
        }
      })
      const ids = ventas.map((v) => v.id)
      const detalleRaw: Record<string, unknown>[] = []
      for (let i = 0; i < ids.length; i += 90) {
        const bloque = ids.slice(i, i + 90)
        detalleRaw.push(...await cargarPaginado<Record<string, unknown>>(() =>
          supabase.from('detalle_venta')
            .select('id,venta_id,producto_id,concepto,cantidad,precio_unitario,importe,forma_pago(metodo),documento')
            .in('venta_id', bloque).order('id', { ascending: true })
        ))
      }
      const lineas: Linea[] = detalleRaw.map((r) => ({
        id: Number(r.id), venta_id: Number(r.venta_id),
        producto_id: r.producto_id == null ? null : Number(r.producto_id),
        concepto: String(r.concepto || ''), cantidad: Number(r.cantidad || 0),
        precio_unitario: Number(r.precio_unitario || 0), importe: Number(r.importe || 0),
        forma_pago: comoRelacion<{ metodo: string }>(r.forma_pago)?.metodo || '—',
        documento: String(r.documento || ''),
      }))
      const detalleIds = lineas.map((d) => d.id)
      const movimientosRaw: Record<string, unknown>[] = []
      for (let i = 0; i < detalleIds.length; i += 90) {
        const bloque = detalleIds.slice(i, i + 90)
        movimientosRaw.push(...await cargarPaginado<Record<string, unknown>>(() =>
          supabase.from('inventario_movimientos')
            .select('id,venta_detalle_id,producto_id,tipo,cantidad')
            .in('venta_detalle_id', bloque).order('id', { ascending: true })
        ))
      }
      const movimientos: Movimiento[] = movimientosRaw.map((r) => ({
        id: Number(r.id), venta_detalle_id: Number(r.venta_detalle_id),
        producto_id: Number(r.producto_id), tipo: String(r.tipo), cantidad: Number(r.cantidad || 0),
      }))
      const existencias: Record<number, number> = {}
      for (const r of existenciasRaw) existencias[Number(r.producto_id)] = Number(r.existencia || 0)
      if (req !== ultimaConsulta.current) return
      setDatos({
        ventas, lineas, movimientos, existencias,
        productos: productosRaw.map((r) => ({
          id: Number(r.id), nombre: String(r.nombre || ''), sku: r.sku == null ? null : String(r.sku),
          unidad: r.unidad == null ? null : String(r.unidad), control_inventario: Boolean(r.control_inventario),
        })),
        empresas: empresasRaw.map((r) => ({ id: Number(r.id), nombre: String(r.nombre || '') })),
        divisiones: divisionesRaw.map((r) => ({ id: Number(r.id), nombre: String(r.nombre || '') })),
      })
    } catch (err: unknown) {
      if (req === ultimaConsulta.current) {
        setDatos(null) // Nunca presentar resultados parciales si falló una consulta.
        setError(`No se pudo completar el control diario: ${errorMensaje(err)}`)
      }
    } finally {
      if (req === ultimaConsulta.current) setCargando(false)
    }
  }, [fechasAplicadas])

  // La hora del servidor puede ser UTC y el navegador estar en Guatemala:
  // establecer la fecha local solo al montar, evitando consultas del dia equivocado.
  useEffect(() => {
    const fecha = hoy()
    setFiltros((prev) => ({ ...prev, desde: fecha, hasta: fecha }))
    setFechasAplicadas({ desde: fecha, hasta: fecha })
    setInicializado(true)
  }, [])
  useEffect(() => { if (inicializado) void cargar() }, [cargar, inicializado])

  const productosMap = useMemo(() => new Map((datos?.productos || []).map((p) => [p.id, p])), [datos])
  const movimientosPorDetalle = useMemo(() => {
    const mapa = new Map<number, Movimiento[]>()
    for (const m of datos?.movimientos || []) {
      const anteriores = mapa.get(m.venta_detalle_id) || []
      anteriores.push(m)
      mapa.set(m.venta_detalle_id, anteriores)
    }
    return mapa
  }, [datos])
  const ventaMap = useMemo(() => new Map((datos?.ventas || []).map((v) => [v.id, v])), [datos])
  const esIncidencia = useCallback((linea: Linea) => {
    const p = linea.producto_id == null ? null : productosMap.get(linea.producto_id)
    const movs = movimientosPorDetalle.get(linea.id) || []
    if (!p) return true // No asumir que un concepto escrito descuenta inventario.
    if (!p.control_inventario) return movs.length > 0
    return movs.length !== 1 || movs[0].tipo !== 'SALIDA' ||
      movs[0].producto_id !== p.id || Math.abs(movs[0].cantidad - linea.cantidad) > 0.00001
  }, [productosMap, movimientosPorDetalle])

  const lineasVisibles = useMemo(() => (datos?.lineas || []).filter((d) => {
    const v = ventaMap.get(d.venta_id)
    if (!v) return false
    if (filtros.ventaId.trim() && String(v.id) !== filtros.ventaId.trim().replace(/^#/, '')) return false
    if (filtros.empresa && String(v.empresa_id) !== filtros.empresa) return false
    if (filtros.division && String(v.division_id) !== filtros.division) return false
    if (filtros.cliente && !coincide(`${v.cliente} ${v.nit}`, filtros.cliente)) return false
    if (filtros.producto && String(d.producto_id) !== filtros.producto) return false
    const p = d.producto_id == null ? null : productosMap.get(d.producto_id)
    if (filtros.control === 'si' && !p?.control_inventario) return false
    if (filtros.control === 'no' && p?.control_inventario) return false
    if (filtros.texto && !coincide(`${p?.nombre || d.concepto} ${p?.sku || ''} ${d.concepto}`, filtros.texto)) return false
    return true
  }), [datos, ventaMap, filtros, productosMap])

  const filasProducto = useMemo(() => {
    const mapa = new Map<string, FilaProducto>()
    for (const d of lineasVisibles) {
      const p = d.producto_id == null ? null : productosMap.get(d.producto_id)
      const clave = p ? `p:${p.id}` : `libre:${normalizar(d.concepto)}`
      let fila = mapa.get(clave)
      if (!fila) {
        fila = {
          key: clave, id: p?.id ?? null, producto: p?.nombre || d.concepto || 'Sin producto',
          sku: p?.sku || '—', unidad: p?.unidad || 'No especificada',
          controla: Boolean(p?.control_inventario), cantidad: 0, total: 0, salidas: 0,
          existencia: p?.control_inventario ? (datos?.existencias[p.id] ?? 0) : null,
          lineas: 0, incidencias: 0,
        }
        mapa.set(clave, fila)
      }
      fila.cantidad += d.cantidad
      fila.total += d.importe
      fila.lineas += 1
      if (esIncidencia(d)) fila.incidencias += 1
      fila.salidas += (movimientosPorDetalle.get(d.id) || [])
        .filter((m) => m.tipo === 'SALIDA' && m.producto_id === d.producto_id)
        .reduce((s, m) => s + m.cantidad, 0)
    }
    return [...mapa.values()].map((p) => ({ ...p, cantidad: redondear(p.cantidad), total: redondear(p.total), salidas: redondear(p.salidas) }))
      .sort((a, b) => a.producto.localeCompare(b.producto, 'es'))
  }, [lineasVisibles, productosMap, datos, movimientosPorDetalle, esIncidencia])

  const ventasVisibles = useMemo(() => {
    const ids = new Set(lineasVisibles.map((d) => d.venta_id))
    return (datos?.ventas || []).filter((v) => ids.has(v.id))
  }, [lineasVisibles, datos])
  const lineasPorVenta = useMemo(() => {
    const mapa = new Map<number, Linea[]>()
    for (const d of datos?.lineas || []) {
      const prev = mapa.get(d.venta_id) || []
      prev.push(d)
      mapa.set(d.venta_id, prev)
    }
    return mapa
  }, [datos])
  const lineasFiltradasPorVenta = useMemo(() => {
    const mapa = new Map<number, Linea[]>()
    for (const d of lineasVisibles) {
      const prev = mapa.get(d.venta_id) || []
      prev.push(d)
      mapa.set(d.venta_id, prev)
    }
    return mapa
  }, [lineasVisibles])
  const resumen = useMemo(() => {
    const unidades = new Set(filasProducto.map((p) => p.unidad.toUpperCase()))
    return {
      ventas: ventasVisibles.length,
      productos: filasProducto.length,
      monto: redondear(lineasVisibles.reduce((s, d) => s + d.importe, 0)),
      cantidad: redondear(lineasVisibles.reduce((s, d) => s + d.cantidad, 0)),
      unidad: unidades.size === 1 ? (filasProducto[0]?.unidad || '') : '',
      incidencias: lineasVisibles.filter(esIncidencia).length,
    }
  }, [filasProducto, lineasVisibles, ventasVisibles, esIncidencia])

  function aplicarFechas(desde: string, hasta: string) {
    setFiltros((prev) => ({ ...prev, desde, hasta }))
    setFechasAplicadas({ desde, hasta })
  }
  function cambiarFiltro<K extends keyof Filtros>(key: K, value: Filtros[K]) {
    setFiltros((prev) => ({ ...prev, [key]: value }))
  }
  const encabezadoPDF = async (doc: jsPDF, titulo: string, subtitulo: string) => {
    const ancho = doc.internal.pageSize.getWidth()
    const logo = await logoData()
    if (logo) doc.addImage(logo, 'PNG', ancho / 2 - 16, 7, 32, 13)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(15)
    doc.setTextColor(25, 31, 40)
    doc.text(titulo, ancho / 2, logo ? 27 : 15, { align: 'center' })
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.text(subtitulo, ancho / 2, logo ? 33 : 21, { align: 'center' })
  }
  const generarPDFGeneral = async () => {
    if (!datos || cargando) return
    setPdfGeneral(true)
    try {
      const doc = new jsPDF('l', 'mm', 'a4')
      await encabezadoPDF(doc, 'CONTROL DIARIO DE INVENTARIO', `${soloFecha(fechasAplicadas.desde)} — ${soloFecha(fechasAplicadas.hasta)}`)
      doc.setFontSize(9)
      doc.text(`Ventas: ${resumen.ventas}   Productos: ${resumen.productos}   Monto vendido: ${dinero(resumen.monto)}   Incidencias: ${resumen.incidencias}`, 12, 43)
      doc.text('Ventas por fecha de venta; existencia restante = EXISTENCIA ACTUAL, no saldo historico al cierre.', 12, 49)
      autoTable(doc, {
        startY: 54,
        head: [['SKU', 'Producto', 'Unidad', 'Cant. vendida', 'Monto Q', 'Salida registrada', 'Existencia actual', 'Revisar']],
        body: filasProducto.map((p) => [p.sku, p.producto, p.unidad, numero(p.cantidad), dinero(p.total), p.controla ? numero(p.salidas) : 'Sin control', p.existencia == null ? '—' : numero(p.existencia), p.incidencias ? String(p.incidencias) : '—']),
        styles: { fontSize: 7, cellPadding: 2 },
        headStyles: { fillColor: [36, 59, 87], textColor: 255 },
        columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } },
        margin: { left: 12, right: 12 },
      })
      const y = Math.min((doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 53, 176) + 8
      autoTable(doc, {
        startY: y,
        head: [['Fecha', 'ID', 'Cliente', 'Empresa', 'Detalle filtrado Q', 'Lineas']],
        body: ventasVisibles.map((v) => {
          const ds = lineasFiltradasPorVenta.get(v.id) || []
          return [v.fecha, `#${v.id}`, v.cliente, v.empresa, dinero(ds.reduce((s, d) => s + d.importe, 0)), String(ds.length)]
        }),
        styles: { fontSize: 7, cellPadding: 2 },
        headStyles: { fillColor: [36, 59, 87], textColor: 255 },
        margin: { left: 12, right: 12 },
      })
      const timestamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')
      doc.save(`control_inventario_ventas_${timestamp}.pdf`)
    } catch (err) { setError(`No se pudo generar PDF: ${errorMensaje(err)}`) }
    finally { setPdfGeneral(false) }
  }
  const generarBoleta = async (venta: Venta) => {
    setPdfVenta(venta.id)
    try {
      const ds = lineasPorVenta.get(venta.id) || []
      const doc = new jsPDF('p', 'mm', 'letter')
      await encabezadoPDF(doc, 'BOLETA DE VENTA', `Venta #${venta.id} · ${soloFecha(venta.fecha)}`)
      doc.setFontSize(10)
      doc.text(`Cliente: ${venta.cliente}`, 13, 44)
      doc.text(`NIT: ${venta.nit}`, 13, 50)
      doc.text(`Empresa: ${venta.empresa}`, 13, 56)
      doc.text(`Division: ${venta.division}`, 13, 62)
      autoTable(doc, {
        startY: 68,
        head: [['Producto / concepto', 'Cant.', 'Unidad', 'P. unit.', 'Importe', 'Forma de pago']],
        body: ds.map((d) => {
          const p = d.producto_id == null ? null : productosMap.get(d.producto_id)
          const nombreReal = p?.control_inventario ? p.nombre : (d.concepto || p?.nombre || '—')
          const diferencia = p?.control_inventario && normalizar(d.concepto) !== normalizar(p.nombre)
          return [diferencia ? `${nombreReal} (concepto previo: ${d.concepto})` : nombreReal, numero(d.cantidad), p?.unidad || '—', dinero(d.precio_unitario), dinero(d.importe), d.forma_pago]
        }),
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [37, 99, 235], textColor: 255 },
        columnStyles: { 1: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
        margin: { left: 13, right: 13 },
      })
      const fin = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 71
      const total = redondear(ds.reduce((s, d) => s + d.importe, 0))
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(11)
      const y = Math.min(fin + 12, 256)
      doc.text(`TOTAL DE VENTA: ${dinero(total)}`, 202, y, { align: 'right' })
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(8)
      doc.setTextColor(90, 90, 90)
      doc.text('Boleta de control de productos vendidos. El saldo por cobrar se consulta en Ventas > Saldos.', 13, Math.min(y + 12, 262))
      doc.save(`boleta_venta_${venta.id}_${venta.fecha}.pdf`)
    } catch (err) { setError(`No se pudo generar la boleta: ${errorMensaje(err)}`) }
    finally { setPdfVenta(null) }
  }

  return (
    <div className="p-4 max-w-7xl mx-auto text-sm">
      <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
        <div className="flex items-center gap-3">
          <img src="/logo.png" alt="Logo" className="h-10" />
          <div><h1 className="text-2xl font-bold">Control diario de inventario</h1>
            <p className="text-gray-600">Ventas, productos, movimientos de salida y existencias.</p></div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/inventario" className="px-3 py-2 bg-slate-700 rounded text-white">Volver a Inventario</Link>
          <Link href="/ventas/reportes" className="px-3 py-2 bg-slate-700 rounded text-white">Reporte de ventas</Link>
          <button onClick={() => void generarPDFGeneral()} disabled={!datos || cargando || pdfGeneral} className="px-3 py-2 rounded bg-blue-700 text-white disabled:opacity-50">
            {pdfGeneral ? 'Generando...' : 'Reporte PDF'}
          </button>
        </div>
      </div>

      <section className="border rounded-lg p-4 mb-4 bg-white">
        <h2 className="font-semibold mb-3">Fecha de venta</h2>
        <div className="flex flex-wrap gap-3 items-end">
          <label className="flex flex-col gap-1">Desde
            <input type="date" value={filtros.desde} onChange={(e) => cambiarFiltro('desde', e.target.value)} className="border rounded p-2" />
          </label>
          <label className="flex flex-col gap-1">Hasta
            <input type="date" value={filtros.hasta} onChange={(e) => cambiarFiltro('hasta', e.target.value)} className="border rounded p-2" />
          </label>
          <button className="px-3 py-2 bg-blue-700 text-white rounded" onClick={() => aplicarFechas(filtros.desde, filtros.hasta)}>Consultar</button>
          <button className="px-3 py-2 border rounded" onClick={() => aplicarFechas(hoy(), hoy())}>Hoy</button>
          <button className="px-3 py-2 border rounded" onClick={() => { const d = new Date(); d.setDate(d.getDate() - 1); const f = fechaLocal(d); aplicarFechas(f, f) }}>Ayer</button>
          <button className="px-3 py-2 border rounded" onClick={() => { const d = new Date(); aplicarFechas(fechaLocal(new Date(d.getFullYear(), d.getMonth(), 1)), hoy()) }}>Mes actual</button>
          <button className="px-3 py-2 border rounded" onClick={() => void cargar()} disabled={cargando}>Actualizar</button>
        </div>
        <p className="text-xs text-gray-600 mt-2">Los filtros de producto, cliente, empresa y división se aplican al instante. Las fechas se consultan al pulsar «Consultar».</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
          <label className="flex flex-col gap-1">Producto
            <select className="border rounded p-2" value={filtros.producto} onChange={(e) => cambiarFiltro('producto', e.target.value)}>
              <option value="">Todos los productos</option>
              {(datos?.productos || []).map((p) => <option key={p.id} value={p.id}>{p.sku ? `${p.sku} — ` : ''}{p.nombre}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">Buscar producto o SKU
            <input className="border rounded p-2" value={filtros.texto} placeholder="Nombre, SKU o concepto" onChange={(e) => cambiarFiltro('texto', e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">Cliente o NIT
            <input className="border rounded p-2" value={filtros.cliente} placeholder="Buscar cliente" onChange={(e) => cambiarFiltro('cliente', e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">ID de venta
            <input className="border rounded p-2" value={filtros.ventaId} placeholder="3931" inputMode="numeric" onChange={(e) => cambiarFiltro('ventaId', e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">Empresa
            <select className="border rounded p-2" value={filtros.empresa} onChange={(e) => cambiarFiltro('empresa', e.target.value)}>
              <option value="">Todas</option>{(datos?.empresas || []).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">División
            <select className="border rounded p-2" value={filtros.division} onChange={(e) => cambiarFiltro('division', e.target.value)}>
              <option value="">Todas</option>{(datos?.divisiones || []).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">Control de inventario
            <select className="border rounded p-2" value={filtros.control} onChange={(e) => cambiarFiltro('control', e.target.value)}>
              <option value="todos">Todos</option><option value="si">Con control</option><option value="no">Sin control</option>
            </select>
          </label>
          <div className="flex items-end"><button className="border rounded p-2 w-full" onClick={() => setFiltros((p) => ({ ...p, producto: '', texto: '', cliente: '', empresa: '', division: '', ventaId: '', control: 'todos' }))}>Limpiar filtros de productos</button></div>
        </div>
      </section>
      {error && <div role="alert" className="border border-red-300 text-red-800 bg-red-50 rounded p-3 mb-4">{error}</div>}
      {cargando && <p className="border rounded p-3 mb-4">Consultando ventas y movimientos...</p>}
      {datos && !cargando && <>
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3 mb-3">
          <div className="border rounded p-3"><p className="text-xs text-gray-500">Ventas con productos filtrados</p><p className="text-xl font-bold">{resumen.ventas}</p></div>
          <div className="border rounded p-3"><p className="text-xs text-gray-500">Monto vendido (filtro)</p><p className="text-xl font-bold">{dinero(resumen.monto)}</p></div>
          <div className="border rounded p-3"><p className="text-xs text-gray-500">Productos distintos</p><p className="text-xl font-bold">{resumen.productos}</p></div>
          <div className="border rounded p-3"><p className="text-xs text-gray-500">Cantidad vendida {resumen.unidad && <span>({resumen.unidad})</span>}</p><p className="text-xl font-bold">{resumen.unidad ? numero(resumen.cantidad) : 'Ver desglose'}</p></div>
          <div className="border rounded p-3"><p className="text-xs text-gray-500">Líneas con alerta</p><p className={`text-xl font-bold ${resumen.incidencias ? 'text-red-700' : 'text-green-700'}`}>{resumen.incidencias}</p></div>
        </div>
        <p className="text-xs text-gray-600 mb-4">Las cantidades de diferentes unidades (quintales, unidades, kg) no se suman entre sí. Los importes corresponden a las líneas filtradas, no necesariamente al total completo de cada venta. La existencia mostrada es <b>actual</b>.</p>
        <section className="border rounded-lg overflow-hidden mb-5">
          <div className="p-3 font-semibold bg-slate-100">Resumen por producto</div>
          <div className="overflow-x-auto"><table className="w-full text-xs border-collapse">
            <thead className="bg-slate-200"><tr>{['Producto / SKU', 'Unidad', 'Cantidad vendida', 'Monto vendido', 'Salida inventario', 'Existencia actual', 'Estado'].map((s) => <th key={s} className="p-2 text-left border">{s}</th>)}</tr></thead>
            <tbody>{filasProducto.map((p) => <tr key={p.key} className="border-b">
              <td className="p-2 border"><b>{p.producto}</b><div className="text-gray-500">{p.sku}</div></td>
              <td className="p-2 border">{p.unidad}</td>
              <td className="p-2 border text-right">{numero(p.cantidad)}</td>
              <td className="p-2 border text-right">{dinero(p.total)}</td>
              <td className="p-2 border text-right">{p.controla ? numero(p.salidas) : 'No aplica'}</td>
              <td className={`p-2 border text-right ${p.existencia != null && p.existencia < 0 ? 'text-red-700 font-bold' : ''}`}>{p.existencia == null ? '—' : numero(p.existencia)}</td>
              <td className="p-2 border">{p.incidencias ? <span className="text-red-700 font-semibold">Revisar {p.incidencias} línea(s)</span> : p.controla ? <span className="text-green-700">Conciliado</span> : 'Sin control'}</td>
            </tr>)}{filasProducto.length === 0 && <tr><td colSpan={7} className="p-4 text-gray-500 text-center">Sin ventas para estos filtros.</td></tr>}</tbody>
          </table></div>
        </section>
        <section className="border rounded-lg overflow-hidden mb-5">
          <div className="p-3 font-semibold bg-slate-100">Ventas del período — por fecha e ID ascendente</div>
          <div className="overflow-x-auto"><table className="w-full text-xs border-collapse">
            <thead className="bg-slate-200"><tr>{['Fecha', 'Venta', 'Cliente', 'Empresa / División', 'Unidades / productos', 'Importe filtrado', 'Boleta'].map((s) => <th key={s} className="p-2 border text-left">{s}</th>)}</tr></thead>
            <tbody>{ventasVisibles.map((v) => {
              const ds = lineasFiltradasPorVenta.get(v.id) || []
              const abierta = desplegadas.includes(v.id)
              const importe = redondear(ds.reduce((s, d) => s + d.importe, 0))
              return <Fragment key={v.id}>
                <tr className="border-b">
                  <td className="p-2 border">{soloFecha(v.fecha)}</td>
                  <td className="p-2 border"><button className="font-bold text-blue-700 underline" onClick={() => setDesplegadas((prev) => abierta ? prev.filter((x) => x !== v.id) : [...prev, v.id])}>#{v.id} {abierta ? '▴' : '▾'}</button></td>
                  <td className="p-2 border">{v.cliente}</td>
                  <td className="p-2 border">{v.empresa}<div className="text-gray-500">{v.division}</div></td>
                  <td className="p-2 border">{ds.length} línea(s)</td>
                  <td className="p-2 border text-right font-semibold">{dinero(importe)}</td>
                  <td className="p-2 border"><button className="px-2 py-1 bg-blue-700 text-white rounded disabled:opacity-50 whitespace-nowrap" disabled={pdfVenta === v.id} onClick={() => void generarBoleta(v)}>{pdfVenta === v.id ? 'Generando...' : 'Boleta PDF'}</button></td>
                </tr>
                {abierta && <tr><td colSpan={7} className="p-3 bg-slate-50 border-t">
                  <p className="font-semibold mb-1">Detalle de productos incluidos en el filtro</p>
                  {ds.map((d) => {
                    const p = d.producto_id == null ? null : productosMap.get(d.producto_id)
                    return <div key={d.id} className="py-1 border-b flex flex-wrap gap-3 justify-between">
                      <span>{p?.nombre || d.concepto} {p?.sku ? `(${p.sku})` : ''}</span>
                      <span>{numero(d.cantidad)} {p?.unidad || ''} × {dinero(d.precio_unitario)} = {dinero(d.importe)}</span>
                      <span className={esIncidencia(d) ? 'text-red-700 font-bold' : 'text-green-700'}>{esIncidencia(d) ? 'Revisar movimiento' : (p?.control_inventario ? 'Salida correcta' : 'Sin control')}</span>
                    </div>
                  })}
                </td></tr>}
              </Fragment>
            })}{ventasVisibles.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-gray-500">Sin ventas para este período y filtros.</td></tr>}</tbody>
          </table></div>
        </section>
        <p className="text-xs text-gray-500">Control de solo lectura. Las salidas se comprueban mediante el ID del detalle de venta. Si una venta antigua fue editada posteriormente, su movimiento puede tener una fecha distinta a la fecha comercial de la venta. Para saldos por cobrar y pagos utiliza Ventas → Saldos por Cliente.</p>
      </>}
    </div>
  )
}
