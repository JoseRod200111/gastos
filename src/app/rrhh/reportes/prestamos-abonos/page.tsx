'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { supabase } from '@/lib/supabaseClient'

type Periodo = {
  id: number
  anio: number
  mes: number
  quincena: number
  fecha_inicio: string
  fecha_fin: string
  estado: string
}

type AbonoPrestamo = {
  prestamo_id: number
  cuota_id: number
  numero_cuota: number
  empleado_id: number
  empleado_codigo: string
  empleado_nombre: string
  fecha_prestamo: string
  monto_prestamo: number
  estado_prestamo: string
  estado_cuota: string
  abono_fecha: string
  registrado_en: string
  movimiento_id: number
  monto_abonado: number
  periodo_id: number | null
  periodo_texto: string
  registrado_por: string
  planilla_id: number | null
  observaciones: string
}


const RRHH_LOGO_URL = '/Logo%20Tech%209_Fondo%20Transparente.png'

const toNum = (value: string | number | null | undefined) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

const money = (value: string | number | null | undefined) => `Q${toNum(value).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`

function todayISO() {
  const d = new Date()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${month}-${day}`
}

function firstDayMonthISO() {
  const d = new Date()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  return `${d.getFullYear()}-${month}-01`
}

function formatDate(fecha: string | null | undefined) {
  if (!fecha) return 'N/A'
  const value = String(fecha)
  const onlyDate = value.includes('T') ? value.slice(0, 10) : value.slice(0, 10)
  const parts = onlyDate.split('-')
  if (parts.length !== 3) return value
  return `${parts[2]}/${parts[1]}/${parts[0]}`
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return 'N/A'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleString('es-GT', {
    timeZone: 'America/Guatemala',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

function fileStamp() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

function cleanFilePart(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9áéíóúñ]+/gi, '_')
    .replace(/^_+|_+$/g, '') || 'reporte'
}

async function getImageDataUrl(src: string) {
  try {
    const res = await fetch(src)
    const blob = await res.blob()

    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onloadend = () => resolve(String(reader.result || ''))
      reader.onerror = reject
      reader.readAsDataURL(blob)
    })
  } catch (error) {
    console.error('No se pudo cargar el logo para el PDF', error)
    return ''
  }
}

function addPdfFooter(doc: jsPDF) {
  const pageCount = doc.getNumberOfPages()
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()

  for (let i = 1; i <= pageCount; i += 1) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.text('Tech Nine', 14, pageHeight - 10)
    doc.text(`Página ${i} de ${pageCount}`, pageWidth - 14, pageHeight - 10, { align: 'right' })
  }
}

function periodoLabel(p?: Periodo) {
  if (!p) return 'Sin período'
  return `${p.anio}-${String(p.mes).padStart(2, '0')} Q${p.quincena} (${p.fecha_inicio} a ${p.fecha_fin})`
}

export default function ReportePrestamosAbonosPage() {
  const [periodos, setPeriodos] = useState<Periodo[]>([])
  const [abonos, setAbonos] = useState<AbonoPrestamo[]>([])
  const [cargado, setCargado] = useState(false)
  const [busqueda, setBusqueda] = useState('')
  const [estadoPrestamoFiltro, setEstadoPrestamoFiltro] = useState('TODOS')
  const [estadoCuotaFiltro, setEstadoCuotaFiltro] = useState('TODOS')
  const [periodoFiltro, setPeriodoFiltro] = useState('')
  const [desdePrestamo, setDesdePrestamo] = useState('')
  const [hastaPrestamo, setHastaPrestamo] = useState('')
  const [desdeAbono, setDesdeAbono] = useState(firstDayMonthISO())
  const [hastaAbono, setHastaAbono] = useState(todayISO())
  const [mensaje, setMensaje] = useState('')
  const [loading, setLoading] = useState(false)
  const [generandoPdf, setGenerandoPdf] = useState(false)

  const abonosFiltrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase()

    return abonos.filter((a) => {
      const texto = `${a.empleado_codigo} ${a.empleado_nombre} ${a.prestamo_id} ${a.cuota_id} ${a.registrado_por} ${a.observaciones}`.toLowerCase()
      if (q && !texto.includes(q)) return false
      if (estadoPrestamoFiltro !== 'TODOS' && a.estado_prestamo !== estadoPrestamoFiltro) return false
      if (estadoCuotaFiltro !== 'TODOS' && a.estado_cuota !== estadoCuotaFiltro) return false
      if (periodoFiltro && String(a.periodo_id || '') !== periodoFiltro) return false
      if (desdePrestamo && a.fecha_prestamo < desdePrestamo) return false
      if (hastaPrestamo && a.fecha_prestamo > hastaPrestamo) return false
      if (desdeAbono && a.abono_fecha < desdeAbono) return false
      if (hastaAbono && a.abono_fecha > hastaAbono) return false
      return true
    })
  }, [abonos, busqueda, estadoPrestamoFiltro, estadoCuotaFiltro, periodoFiltro, desdePrestamo, hastaPrestamo, desdeAbono, hastaAbono])

  const resumen = useMemo(() => {
    const empleadosUnicos = new Set(abonosFiltrados.map((a) => a.empleado_id))
    const prestamosUnicos = new Set(abonosFiltrados.map((a) => a.prestamo_id))
    return {
      movimientos: abonosFiltrados.length,
      empleados: empleadosUnicos.size,
      prestamos: prestamosUnicos.size,
      abonado: abonosFiltrados.reduce((acc, a) => acc + toNum(a.monto_abonado), 0),
      desde: desdeAbono || 'Sin inicio',
      hasta: hastaAbono || 'Sin fin',
    }
  }, [abonosFiltrados, desdeAbono, hastaAbono])

  const cargarDatos = async () => {
    setLoading(true)
    setCargado(false)
    setMensaje('')
    setAbonos([])
    try {
      const rows: AbonoPrestamo[] = []
      for (let from = 0; ; from += 500) {
        const {data, error} = await supabase.rpc('rrhh_reporte_abonos_prestamos')
          .order('movimiento_id', {ascending: false}).range(from, from + 499)
        if (error) throw new Error(error.message)
        rows.push(...((data || []) as AbonoPrestamo[]))
        if ((data || []).length < 500) break
      }
      const {data: pers, error: perError} = await supabase.from('rrhh_periodos_planilla')
        .select('id,anio,mes,quincena,fecha_inicio,fecha_fin,estado').order('fecha_inicio', {ascending:false})
      if (perError) throw new Error(perError.message)
      setPeriodos((pers || []) as Periodo[])
      setAbonos(rows.sort((a,b) => b.abono_fecha.localeCompare(a.abono_fecha) || b.movimiento_id-a.movimiento_id))
      setCargado(true)
    } catch (err) {
      setMensaje(err instanceof Error ? err.message : 'Error cargando reporte.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    cargarDatos()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const generarPDF = async () => {
    if (!cargado || loading) return

    setGenerandoPdf(true)
    setMensaje('')

    try {
      const doc = new jsPDF('l', 'mm', 'letter')
      const logo = await getImageDataUrl(RRHH_LOGO_URL)
      const pageWidth = doc.internal.pageSize.getWidth()

      if (logo) doc.addImage(logo, 'PNG', pageWidth / 2 - 14, 8, 28, 20)

      doc.setFont('helvetica', 'bold')
      doc.setFontSize(15)
      doc.text('Reporte detallado de abonos a préstamos', 14, 36)

      doc.setFont('helvetica', 'normal')
      doc.setFontSize(9)
      doc.text(`Rango abono: ${resumen.desde} a ${resumen.hasta}`, 14, 43)
      doc.text(`Generado: ${formatDateTime(new Date().toISOString())}`, 14, 48)

      autoTable(doc, {
        startY: 54,
        head: [['Resumen', 'Valor']],
        body: [
          ['Búsqueda', busqueda || 'Todas'],
          ['Estado de préstamo / cuota', `${estadoPrestamoFiltro} / ${estadoCuotaFiltro}`],
          ['Período de pago', periodoFiltro ? periodoLabel(periodos.find(p => String(p.id) === periodoFiltro)) : 'Todos'],
          ['Fecha de préstamo', `${desdePrestamo || 'Sin inicio'} a ${hastaPrestamo || 'Sin fin'}`],
          ['Movimientos', String(resumen.movimientos)],
          ['Empleados', String(resumen.empleados)],
          ['Préstamos incluidos', String(resumen.prestamos)],
          ['Total abonado', money(resumen.abonado)],
        ],
        styles: { fontSize: 8 },
        headStyles: { fillColor: [30, 41, 59] },
        rowPageBreak: 'avoid',
      })

      const finalY = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 75

      autoTable(doc, {
        startY: finalY + 8,
        head: [['Fecha de pago', 'Empleado', 'Préstamo', 'Cuota', 'Monto abono', 'Período', 'Registró', 'Ficha']],
        body: abonosFiltrados.map((a) => [
          formatDate(a.abono_fecha),
          `${a.empleado_codigo} - ${a.empleado_nombre}`,
          `#${a.prestamo_id}`,
          `${a.numero_cuota}`,
          money(a.monto_abonado),
          a.periodo_texto,
          `${a.registrado_por}\n${formatDateTime(a.registrado_en)}`,
          `Ficha #${a.planilla_id}`,
        ]),
        styles: { fontSize: 7, cellPadding: 1.5 },
        headStyles: { fillColor: [30, 41, 59] },
        rowPageBreak: 'avoid',
        columnStyles: {
          0: { cellWidth: 25 },
          1: { cellWidth: 55 },
          2: { cellWidth: 18 },
          3: { cellWidth: 14 },
          4: { halign: 'right', cellWidth: 20 },
          5: { cellWidth: 34 },
          6: { cellWidth: 42 },
          7: { cellWidth: 22 },
        },
      })

      addPdfFooter(doc)
      doc.save(`reporte_abonos_prestamos_${cleanFilePart(busqueda || 'general')}_${fileStamp()}.pdf`)
    } catch (err) {
      console.error(err)
      setMensaje(err instanceof Error ? err.message : 'Error generando PDF.')
    } finally {
      setGenerandoPdf(false)
    }
  }

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="flex justify-center mb-4">
        <img src={RRHH_LOGO_URL} alt="Logo Empresa" className="h-14" />
      </div>

      <h1 className="text-2xl font-bold mb-1">Abonos de préstamos</h1>
      <p className="text-sm text-gray-600 mb-4">
        Movimientos de cobro registrados en planillas pagadas, incluidos los abonos parciales.
      </p>

      <div className="flex gap-2 mb-4">
        <Link href="/rrhh" className="bg-slate-700 hover:bg-slate-800 text-white px-3 py-2 rounded text-sm">Volver a RRHH</Link>
        <Link href="/rrhh/prestamos" className="bg-purple-600 hover:bg-purple-700 text-white px-3 py-2 rounded text-sm">Registrar préstamos</Link>
        <button type="button" onClick={cargarDatos} className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 rounded text-sm" disabled={loading}>
          {loading ? 'Cargando...' : 'Recargar'}
        </button>
        <button type="button" onClick={generarPDF} className="bg-green-600 hover:bg-green-700 text-white px-3 py-2 rounded text-sm" disabled={generandoPdf || loading || !cargado}>
          {generandoPdf ? 'Generando...' : 'Reporte PDF'}
        </button>
      </div>

      {mensaje && <div className="mb-4 border rounded p-3 text-sm bg-yellow-50">{mensaje}</div>}

      <section className="border rounded-lg p-4 bg-white mb-4">
        <h2 className="font-semibold mb-3">Filtros</h2>
        <div className="grid gap-3 md:grid-cols-4">
          <label className="text-sm">
            Buscar empleado / usuario / préstamo
            <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} className="mt-1 border rounded px-3 py-2 w-full" placeholder="Nombre, código, # préstamo..." />
          </label>

          <label className="text-sm">
            Estado préstamo
            <select value={estadoPrestamoFiltro} onChange={(e) => setEstadoPrestamoFiltro(e.target.value)} className="mt-1 border rounded px-3 py-2 w-full">
              <option value="TODOS">Todos</option>
              <option value="ACTIVO">Activo</option>
              <option value="PAGADO">Pagado</option>
              <option value="ANULADO">Anulado</option>
            </select>
          </label>

          <label className="text-sm">
            Estado cuota
            <select value={estadoCuotaFiltro} onChange={(e) => setEstadoCuotaFiltro(e.target.value)} className="mt-1 border rounded px-3 py-2 w-full">
              <option value="TODOS">Todas</option>
              <option value="PENDIENTE">Pendiente</option>
              <option value="APLICADA">Aplicada</option>
              <option value="ANULADA">Anulada</option>
            </select>
          </label>

          <label className="text-sm">
            Período
            <select value={periodoFiltro} onChange={(e) => setPeriodoFiltro(e.target.value)} className="mt-1 border rounded px-3 py-2 w-full">
              <option value="">Todos</option>
              {periodos.map((p) => (
                <option key={p.id} value={p.id}>{periodoLabel(p)}</option>
              ))}
            </select>
          </label>

          <label className="text-sm">
            Préstamo desde
            <input type="date" value={desdePrestamo} onChange={(e) => setDesdePrestamo(e.target.value)} className="mt-1 border rounded px-3 py-2 w-full" />
          </label>

          <label className="text-sm">
            Préstamo hasta
            <input type="date" value={hastaPrestamo} onChange={(e) => setHastaPrestamo(e.target.value)} className="mt-1 border rounded px-3 py-2 w-full" />
          </label>

          <label className="text-sm">
            Abono desde
            <input type="date" value={desdeAbono} onChange={(e) => setDesdeAbono(e.target.value)} className="mt-1 border rounded px-3 py-2 w-full" />
          </label>

          <label className="text-sm">
            Abono hasta
            <input type="date" value={hastaAbono} onChange={(e) => setHastaAbono(e.target.value)} className="mt-1 border rounded px-3 py-2 w-full" />
          </label>
        </div>

        <div className="mt-3">
          <button
            type="button"
            onClick={() => {
              setBusqueda('')
              setEstadoPrestamoFiltro('TODOS')
              setEstadoCuotaFiltro('TODOS')
              setPeriodoFiltro('')
              setDesdePrestamo('')
              setHastaPrestamo('')
              setDesdeAbono('')
              setHastaAbono('')
            }}
            className="bg-slate-500 hover:bg-slate-600 text-white px-3 py-2 rounded text-sm"
          >
            Limpiar filtros
          </button>
        </div>
      </section>

      <section className="grid gap-3 md:grid-cols-4 mb-4">
        <div className="border rounded p-3 bg-white">
          <div className="text-xs text-gray-500">Movimientos</div>
          <div className="text-xl font-bold">{cargado ? resumen.movimientos : '—'}</div>
        </div>
        <div className="border rounded p-3 bg-white">
          <div className="text-xs text-gray-500">Empleados</div>
          <div className="text-xl font-bold">{cargado ? resumen.empleados : '—'}</div>
        </div>
        <div className="border rounded p-3 bg-white">
          <div className="text-xs text-gray-500">Préstamos</div>
          <div className="text-xl font-bold">{cargado ? resumen.prestamos : '—'}</div>
        </div>
        <div className="border rounded p-3 bg-white">
          <div className="text-xs text-gray-500">Total abonado</div>
          <div className="text-xl font-bold text-green-700">{cargado ? money(resumen.abonado) : '—'}</div>
        </div>
      </section>

      <section className="border rounded-lg bg-white overflow-auto">
        <table className="w-full text-sm border-collapse">
          <thead className="bg-slate-200">
            <tr>
              <th className="border px-2 py-2 text-left">Fecha de pago</th>
              <th className="border px-2 py-2 text-left">Empleado</th>
              <th className="border px-2 py-2 text-left">Préstamo</th>
              <th className="border px-2 py-2 text-center">Cuota</th>
              <th className="border px-2 py-2 text-right">Monto préstamo</th>
              <th className="border px-2 py-2 text-right">Monto abonado</th>
              <th className="border px-2 py-2 text-left">Período</th>
              <th className="border px-2 py-2 text-left">Registró</th>
              <th className="border px-2 py-2 text-left">Observaciones</th>
            </tr>
          </thead>
          <tbody>
            {abonosFiltrados.map((a) => (
              <tr key={a.movimiento_id}>
                <td className="border px-2 py-2">{formatDate(a.abono_fecha)}</td>
                <td className="border px-2 py-2">{a.empleado_codigo} - {a.empleado_nombre}</td>
                <td className="border px-2 py-2">
                  #{a.prestamo_id}
                  <div className="text-xs text-gray-500">Fecha: {formatDate(a.fecha_prestamo)} / Estado: {a.estado_prestamo}</div>
                </td>
                <td className="border px-2 py-2 text-center">
                  {a.numero_cuota}
                  <div className="text-xs text-gray-500">{a.estado_cuota}</div>
                </td>
                <td className="border px-2 py-2 text-right">{money(a.monto_prestamo)}</td>
                <td className="border px-2 py-2 text-right font-semibold">{money(a.monto_abonado)}</td>
                <td className="border px-2 py-2">{a.periodo_texto}</td>
                <td className="border px-2 py-2">{a.registrado_por}<div className="text-xs text-gray-500">{formatDateTime(a.registrado_en)}</div></td>
                <td className="border px-2 py-2">
                  {a.observaciones || '—'}
                  <div className="text-xs text-gray-500">
                    Ficha #{a.planilla_id} / Movimiento #{a.movimiento_id}
                  </div>
                </td>
              </tr>
            ))}

            {abonosFiltrados.length === 0 && (
              <tr>
                <td colSpan={9} className="border px-3 py-6 text-center text-gray-500">
                  {loading ? 'Cargando abonos…' : !cargado ? 'No se pudo verificar la información.' : 'No hay abonos registrados con los filtros seleccionados.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  )
}
