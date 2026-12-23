'use client'

import { useEffect, useMemo, useState, type ChangeEvent } from 'react'
import Link from 'next/link'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { supabase } from '@/lib/supabaseClient'


const RRHH_LOGO_URL = '/Logo%20Tech%209_Fondo%20Transparente.png'
type Empleado = {
  id: number
  codigo: string
  nombre_completo: string
  estado: string
}

type Periodo = {
  id: number
  anio: number
  mes: number
  quincena: number
  fecha_inicio: string
  fecha_fin: string
  estado: string
}

type Prestamo = {
  id: number
  empleado_id: number
  fecha: string
  monto_total: number
  numero_cuotas: number
  observaciones: string | null
  estado: 'ACTIVO' | 'PAGADO' | 'ANULADO'
  created_at: string
  empleado_codigo: string
  empleado_nombre: string
}

type Cuota = {
  id: number
  prestamo_id: number
  numero_cuota: number
  periodo_id: number | null
  monto: number
  estado: 'PENDIENTE' | 'APLICADA' | 'ANULADA'
  periodo_texto: string
  abonado: number
  saldo: number
  saldo_habilitado: number
  clasificacion: string
}

type SaldoCuota = {
  cuota_id: number
  deuda_id: number
  empleado_id: number
  periodo_origen_id: number | null
  estado_cuota: Cuota['estado']
  estado_deuda: Prestamo['estado']
  monto_original: number
  abonado_con_traza: number
  saldo_matematico: number
  saldo_habilitado: number
  clasificacion: string
}

type FormState = {
  empleado_id: string
  fecha: string
  monto_total: string
  numero_cuotas: string
  inicio_anio: string
  inicio_mes: string
  inicio_quincena: string
  observaciones: string
}

type FichaCerrada = { empleado_id: number; periodo_id: number }

type EditCuotaState = {
  id: number
  monto: string
  periodo_id: string
}

const emptyForm = (): FormState => ({
  empleado_id: '',
  fecha: todayISO(),
  monto_total: '',
  numero_cuotas: '1',
  inicio_anio: String(new Date().getFullYear()),
  inicio_mes: String(new Date().getMonth() + 1),
  inicio_quincena: new Date().getDate() <= 15 ? '1' : '2',
  observaciones: '',
})

const toNum = (value: string | number | null | undefined) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

const money = (value: string | number | null | undefined) => `Q${toNum(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

function resumenCuotas(cuotas: Cuota[]) {
  return cuotas.reduce((acc, c) => {
    acc.totalCuotas = round2(acc.totalCuotas + toNum(c.monto))
    acc.aplicado = round2(acc.aplicado + c.abonado)
    acc.pendiente = round2(acc.pendiente + c.saldo_habilitado)
    if (c.estado === 'ANULADA') acc.anulado = round2(acc.anulado + toNum(c.monto))
    return acc
  }, { aplicado: 0, pendiente: 0, anulado: 0, totalCuotas: 0 })
}

function estadoCuota(c: Cuota) {
  if (c.clasificacion === 'HISTORICA_APLICADA_SIN_TRAZA_NO_COBRAR') return 'Aplicada sin respaldo'
  if (c.clasificacion === 'HISTORICA_PENDIENTE_PROTEGIDA_NO_COBRAR') return 'Pendiente protegido'
  if (c.clasificacion === 'ERROR_SOBREABONO' || c.clasificacion === 'REVISAR_ESTADO_FRENTE_A_ABONOS') return 'Revisar saldo'
  if (c.estado === 'PENDIENTE' && c.abonado > 0 && c.saldo > 0) return 'Abono parcial'
  return c.estado === 'APLICADA' ? 'Pagada' : c.estado === 'ANULADA' ? 'Anulada' : 'Pendiente'
}

function saldoPendienteNominal(c: Cuota) {
  return c.estado === 'PENDIENTE' ? Math.max(0, c.saldo) : 0
}

async function cargarPaginas<T>(obtener: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, nombre: string) {
  const filas: T[] = []
  const tam = 500
  for (let desde = 0; desde < 100000; desde += tam) {
    const { data, error } = await obtener(desde, desde + tam - 1)
    if (error) throw new Error(`Error cargando ${nombre}: ${error.message}`)
    const lote = data || []
    filas.push(...lote)
    if (lote.length < tam) return filas
  }
  throw new Error(`Se alcanzó el límite de seguridad al cargar ${nombre}. No se mostrarán totales parciales.`)
}

function todayISO() {
  const d = new Date()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${month}-${day}`
}

const periodoLabel = (p: Periodo) => `${p.anio}-${String(p.mes).padStart(2, '0')} Q${p.quincena} (${p.fecha_inicio} a ${p.fecha_fin})`

function formatDate(fecha: string) {
  if (!fecha) return 'N/A'
  const parts = fecha.split('-')
  if (parts.length !== 3) return fecha
  return `${parts[2]}/${parts[1]}/${parts[0]}`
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

export default function RrhhPrestamosPage() {
  const [empleados, setEmpleados] = useState<Empleado[]>([])
  const [periodos, setPeriodos] = useState<Periodo[]>([])
  const [prestamos, setPrestamos] = useState<Prestamo[]>([])
  const [fichasCerradas, setFichasCerradas] = useState<FichaCerrada[]>([])
  const [cuotas, setCuotas] = useState<Cuota[]>([])
  const [form, setForm] = useState<FormState>(emptyForm())
  const [editCuotas, setEditCuotas] = useState<Record<number, EditCuotaState>>({})
  const [busqueda, setBusqueda] = useState('')
  const [estadoFiltro, setEstadoFiltro] = useState('ACTIVO')
  const [prestamoSeleccionado, setPrestamoSeleccionado] = useState<number | null>(null)
  const [mensaje, setMensaje] = useState('')
  const [loading, setLoading] = useState(true)
  const [datosValidos, setDatosValidos] = useState(false)
  const [saving, setSaving] = useState(false)
  const [generandoPdf, setGenerandoPdf] = useState<string | null>(null)

  const empleadoMap = useMemo(() => {
    const map = new Map<number, Empleado>()
    empleados.forEach((e) => map.set(e.id, e))
    return map
  }, [empleados])

  const cuotasPorPrestamo = useMemo(() => {
    const map = new Map<number, Cuota[]>()
    cuotas.forEach((c) => {
      const arr = map.get(c.prestamo_id) || []
      arr.push(c)
      map.set(c.prestamo_id, arr)
    })
    map.forEach((arr) => arr.sort((a, b) => a.numero_cuota - b.numero_cuota))
    return map
  }, [cuotas])

  const periodosCerrados = useMemo(() => new Set(fichasCerradas.map(f => `${f.empleado_id}:${f.periodo_id}`)), [fichasCerradas])
  const seleccionado = prestamos.find(p => p.id === prestamoSeleccionado)
  const cuotasSeleccionadas = prestamoSeleccionado === null ? [] : (cuotasPorPrestamo.get(prestamoSeleccionado) || [])
  const huboCambios = cuotasSeleccionadas.some(c => {
    const e = editCuotas[c.id]
    return c.estado === 'PENDIENTE' && !!e && (e.monto.trim() === '' || Number(e.monto) !== toNum(c.monto) || e.periodo_id !== (c.periodo_id == null ? '' : String(c.periodo_id)))
  })
  const totalProgramado = round2(cuotasSeleccionadas.reduce((total, c) => total + (c.estado === 'PENDIENTE' ? toNum(editCuotas[c.id]?.monto) : toNum(c.monto)), 0))
  const diferenciaProgramada = round2(totalProgramado - toNum(seleccionado?.monto_total))

  const prestamosFiltrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    return prestamos.filter((p) => {
      const texto = `#${p.id} ${p.id} ${p.empleado_codigo} ${p.empleado_nombre} ${p.observaciones || ''}`.toLowerCase()
      if (q && !texto.includes(q)) return false
      if (estadoFiltro !== 'TODOS' && p.estado !== estadoFiltro) return false
      return true
    })
  }, [prestamos, busqueda, estadoFiltro])

  const resumen = useMemo(() => {
    return prestamosFiltrados.reduce(
      (acc, p) => {
        const r = resumenCuotas(cuotasPorPrestamo.get(p.id) || [])
        acc.total = round2(acc.total + toNum(p.monto_total))
        acc.pendiente = round2(acc.pendiente + r.pendiente)
        acc.abonado = round2(acc.abonado + r.aplicado)
        return acc
      },
      { total: 0, pendiente: 0, abonado: 0 }
    )
  }, [prestamosFiltrados, cuotasPorPrestamo])

  const cargarPrestamos = async () => {
    setLoading(true)
    setDatosValidos(false)
    setMensaje('')
    try {
      const [empRows, perRows, prestBase, cuotaBase, saldos, cerradas] = await Promise.all([
        cargarPaginas<Empleado>((desde, hasta) => supabase.from('rrhh_empleados')
          .select('id,codigo,nombre_completo,estado').order('nombre_completo').order('id').range(desde, hasta), 'empleados'),
        cargarPaginas<Periodo>((desde, hasta) => supabase.from('rrhh_periodos_planilla')
          .select('id,anio,mes,quincena,fecha_inicio,fecha_fin,estado').order('fecha_inicio', { ascending: false }).order('id').range(desde, hasta), 'períodos'),
        cargarPaginas<Omit<Prestamo, 'empleado_codigo' | 'empleado_nombre'>>((desde, hasta) => supabase.from('rrhh_prestamos')
          .select('id,empleado_id,fecha,monto_total,numero_cuotas,observaciones,estado,created_at').order('fecha', { ascending: false }).order('id', { ascending: false }).range(desde, hasta), 'préstamos'),
        cargarPaginas<Pick<Cuota, 'id' | 'prestamo_id' | 'numero_cuota' | 'periodo_id' | 'monto' | 'estado'>>((desde, hasta) => supabase.from('rrhh_prestamo_cuotas')
          .select('id,prestamo_id,numero_cuota,periodo_id,monto,estado').order('id').range(desde, hasta), 'cuotas'),
        cargarPaginas<SaldoCuota>((desde, hasta) => supabase.rpc('rrhh_cuotas_saldos_control')
          .eq('tipo', 'PRESTAMO').order('cuota_id').range(desde, hasta), 'saldos de cuotas'),
        cargarPaginas<FichaCerrada>((desde, hasta) => supabase.from('rrhh_planilla_empleado')
          .select('empleado_id,periodo_id').in('estado', ['PAGADO', 'ANULADO']).order('id').range(desde, hasta), 'fichas cerradas'),
      ])
      const emps = new Map(empRows.map(e => [Number(e.id), e]))
      const pers = new Map(perRows.map(p => [Number(p.id), p]))
      const padres = new Map(prestBase.map(p => [Number(p.id), p]))
      const control = new Map(saldos.map(c => [Number(c.cuota_id), c]))
      if (control.size !== cuotaBase.length || saldos.length !== cuotaBase.length) {
        throw new Error('La información de saldos no está completa. Actualiza antes de consultar o modificar préstamos.')
      }
      const prestRows: Prestamo[] = prestBase.map(row => {
        const emp = emps.get(Number(row.empleado_id))
        return { ...row, empleado_codigo: emp?.codigo || '—', empleado_nombre: emp?.nombre_completo || 'Empleado no encontrado' }
      })
      const cuotaRows: Cuota[] = cuotaBase.map(row => {
        const saldo = control.get(Number(row.id))
        const padre = padres.get(Number(row.prestamo_id))
        if (!saldo || !padre || Number(saldo.deuda_id) !== Number(row.prestamo_id) || Number(saldo.empleado_id) !== Number(padre.empleado_id) ||
          saldo.estado_cuota !== row.estado || saldo.estado_deuda !== padre.estado || toNum(saldo.monto_original) !== toNum(row.monto) ||
          (saldo.periodo_origen_id == null ? null : Number(saldo.periodo_origen_id)) !== (row.periodo_id == null ? null : Number(row.periodo_id)) || [saldo.abonado_con_traza, saldo.saldo_matematico, saldo.saldo_habilitado].some(v => v == null || !Number.isFinite(Number(v)))) {
          throw new Error('Las cuotas cambiaron mientras se cargaban. Actualiza para obtener sus saldos correctos.')
        }
        const periodo = row.periodo_id ? pers.get(Number(row.periodo_id)) : undefined
        return { ...row, periodo_texto: periodo ? periodoLabel(periodo) : 'Sin período fijo',
          abonado: toNum(saldo.abonado_con_traza), saldo: toNum(saldo.saldo_matematico),
          saldo_habilitado: toNum(saldo.saldo_habilitado), clasificacion: saldo.clasificacion }
      })
      const edits: Record<number, EditCuotaState> = {}
      cuotaRows.forEach(c => { edits[c.id] = { id: c.id, monto: String(c.monto), periodo_id: c.periodo_id ? String(c.periodo_id) : '' } })
      setFichasCerradas(cerradas)
      setEmpleados(empRows)
      setPeriodos(perRows)
      setPrestamos(prestRows)
      setCuotas(cuotaRows)
      setEditCuotas(edits)
      setDatosValidos(true)
      return true
    } catch (err) {
      console.error(err)
      setFichasCerradas([])
      setPrestamos([])
      setCuotas([])
      setEditCuotas({})
      setMensaje(err instanceof Error ? err.message : 'Error cargando préstamos.')
      return false
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void cargarPrestamos()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const guardarPrestamo = async () => {
    if (saving || loading || !datosValidos) return
    setMensaje('')

    if (!form.empleado_id) {
      alert('Selecciona un empleado.')
      return
    }

    if (!form.fecha) {
      alert('Selecciona la fecha del préstamo.')
      return
    }

    const montoTotal = round2(toNum(form.monto_total))
    const numeroCuotas = Number(form.numero_cuotas)

    if (montoTotal <= 0 || !Number.isFinite(montoTotal)) {
      alert('El monto total debe ser mayor que 0.')
      return
    }

    if (!Number.isInteger(numeroCuotas) || numeroCuotas <= 0 || numeroCuotas > 120) {
      alert('El numero de cuotas debe ser un entero entre 1 y 120.')
      return
    }

    setSaving(true)

    try {
      // Un unico RPC crea prestamo, quincenas y cuotas en una transaccion.
      const { error } = await supabase.rpc('rrhh_crear_prestamo_con_cuotas', {
        p_empleado_id: Number(form.empleado_id),
        p_fecha: form.fecha,
        p_monto_total: montoTotal,
        p_numero_cuotas: numeroCuotas,
        p_anio: Number(form.inicio_anio),
        p_mes: Number(form.inicio_mes),
        p_quincena: Number(form.inicio_quincena),
        p_observaciones: form.observaciones.trim() || null,
      })
      if (error) throw new Error(`No se guardo el prestamo: ${error.message}`)

      setForm(emptyForm())
      if (await cargarPrestamos()) setMensaje('Préstamo creado correctamente.')
    } catch (err) {
      console.error(err)
      setMensaje(err instanceof Error ? err.message : 'Error guardando préstamo.')
    } finally {
      setSaving(false)
    }
  }

  const anularPrestamo = async (prestamo: Prestamo) => {
    if (saving || loading || !datosValidos || prestamo.estado !== 'ACTIVO') return
    if ((cuotasPorPrestamo.get(prestamo.id) || []).some(c => c.estado !== 'PENDIENTE' || c.abonado > 0 || c.clasificacion !== 'PENDIENTE_SIN_ABONOS')) {
      setMensaje('El préstamo tiene cobros o cuotas protegidas; no admite anulación simple.')
      return
    }
    if (!confirm(`¿Anular el prestamo #${prestamo.id}? Solo es posible si ninguna cuota fue cobrada. Se conservara el historial.`)) return
    setSaving(true)
    setMensaje('')
    try {
      const { error } = await supabase.rpc('rrhh_anular_prestamo_seguro', {
        p_prestamo_id: prestamo.id,
      })
      if (error) throw new Error(error.message)
      if (await cargarPrestamos()) setMensaje('Préstamo anulado. No se eliminó ningún registro histórico.')
    } catch (err) {
      console.error(err)
      setMensaje(err instanceof Error ? err.message : 'Error anulando prestamo.')
    } finally {
      setSaving(false)
    }
  }

  const guardarCuotasPrestamo = async (prestamoId: number) => {
    if (saving || loading || !datosValidos) return
    const prestamo = prestamos.find((p) => p.id === prestamoId)
    if (!prestamo || prestamo.estado !== 'ACTIVO') return
    const pendientes = (cuotasPorPrestamo.get(prestamoId) || []).filter((c) => c.estado === 'PENDIENTE')
    const payload: {
      id: number
      monto: number
      periodo_id: number | null
      monto_original: number
      periodo_original: number | null
    }[] = []
    for (const cuota of pendientes) {
      const edit = editCuotas[cuota.id]
      const monto = Number(edit?.monto)
      if (cuota.clasificacion !== 'PENDIENTE_SIN_ABONOS' && (monto !== toNum(cuota.monto) || (edit?.periodo_id || '') !== (cuota.periodo_id ? String(cuota.periodo_id) : ''))) {
        setMensaje('Una cuota con abonos o protegida no puede modificarse desde esta pantalla.')
        return
      }
      if (!edit || !edit.monto.trim() || !Number.isFinite(monto) || monto <= 0 || Math.abs(Math.round(monto * 100) - monto * 100) > 1e-6) {
        setMensaje(`La cuota #${cuota.numero_cuota} debe tener un importe positivo con hasta dos decimales.`)
        return
      }
      const periodoId = edit.periodo_id ? Number(edit.periodo_id) : null
      const cambio = monto !== toNum(cuota.monto) || periodoId !== (cuota.periodo_id == null ? null : Number(cuota.periodo_id))
      if (cambio) {
        const periodo = periodos.find(p => Number(p.id) === periodoId)
        if (!periodo || periodo.estado !== 'ABIERTO' || periodo.fecha_fin < prestamo.fecha || periodosCerrados.has(`${prestamo.empleado_id}:${periodo.id}`)) {
          setMensaje(`Selecciona una quincena válida y abierta para la cuota #${cuota.numero_cuota}.`)
          return
        }
      }
      payload.push({
        id: cuota.id,
        monto,
        periodo_id: periodoId,
        monto_original: cuota.monto,
        periodo_original: cuota.periodo_id,
      })
    }
    const total = round2(payload.reduce((sum, c) => sum + c.monto, 0) + (cuotasPorPrestamo.get(prestamoId) || []).filter(c => c.estado === 'APLICADA').reduce((sum, c) => sum + toNum(c.monto), 0))
    if (total !== round2(toNum(prestamo.monto_total))) {
      setMensaje('Los montos originales de las cuotas deben sumar el capital del préstamo. Ajusta la programación sin cambiar el total.')
      return
    }
    if (!payload.some(c => c.monto !== toNum(c.monto_original) || c.periodo_id !== (c.periodo_original == null ? null : Number(c.periodo_original)))) {
      setMensaje('No hay cambios de programación para guardar.')
      return
    }
    if (!confirm('¿Guardar la programación? Se conservará el capital original. Esto no registra cobros. Si hay una planilla guardada, vuelve a cargarla y guardarla antes de pagar.')) return
    setSaving(true)
    setMensaje('')
    try {
      const { error } = await supabase.rpc('rrhh_editar_cuotas_prestamo', {
        p_prestamo_id: prestamoId,
        p_cuotas: payload,
      })
      if (error) throw new Error(error.message)
      if (await cargarPrestamos()) setMensaje('Programación guardada sin cobrar cuotas. Si ya había un borrador de planilla, vuelve a cargarlo y guardarlo.')
    } catch (err) {
      console.error(err)
      setMensaje(err instanceof Error ? err.message : 'Error actualizando cuotas.')
    } finally {
      setSaving(false)
    }
  }

  const actualizarEditCuota = (cuotaId: number, patch: Partial<EditCuotaState>) => {
    setEditCuotas((prev) => ({
      ...prev,
      [cuotaId]: { ...prev[cuotaId], ...patch },
    }))
  }

  const resumenDePrestamo = (prestamoId: number) => resumenCuotas(cuotasPorPrestamo.get(prestamoId) || [])

  const crearDocumentoPrestamos = async (titulo: string) => {
    const doc = new jsPDF('p', 'mm', 'letter')
    const pageWidth = doc.internal.pageSize.getWidth()
    const logo = await getImageDataUrl(RRHH_LOGO_URL)

    if (logo) {
      doc.addImage(logo, 'PNG', 14, 8, 22, 22)
    }

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(15)
    doc.text(titulo, pageWidth / 2, 17, { align: 'center' })

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.text(`Generado: ${new Date().toLocaleString()}`, pageWidth - 14, 10, { align: 'right' })

    doc.setDrawColor(30, 41, 59)
    doc.setLineWidth(0.2)
    doc.line(14, 32, pageWidth - 14, 32)

    return doc
  }

  const generarPDFGeneralDeuda = async () => {
    if (loading || !datosValidos || saving) return
    setGenerandoPdf('general')
    setMensaje('')

    try {
      const doc = await crearDocumentoPrestamos('REPORTE GENERAL DE DEUDA POR PRÉSTAMOS')
      const prestamosBase = prestamosFiltrados
      const empleadosResumen = new Map<number, {
        codigo: string
        nombre: string
        prestamos: number
        total: number
        abonado: number
        pendiente: number
        anulado: number
      }>()

      prestamosBase.forEach((p) => {
        const resumenPrestamo = resumenDePrestamo(p.id)
        const actual = empleadosResumen.get(p.empleado_id) || {
          codigo: p.empleado_codigo,
          nombre: p.empleado_nombre,
          prestamos: 0,
          total: 0,
          abonado: 0,
          pendiente: 0,
          anulado: 0,
        }

        actual.prestamos += 1
        actual.total = round2(actual.total + toNum(p.monto_total))
        actual.abonado = round2(actual.abonado + resumenPrestamo.aplicado)
        actual.pendiente = round2(actual.pendiente + resumenPrestamo.pendiente)
        actual.anulado = round2(actual.anulado + resumenPrestamo.anulado)
        empleadosResumen.set(p.empleado_id, actual)
      })

      const totalPrestado = Array.from(empleadosResumen.values()).reduce((sum, e) => round2(sum + e.total), 0)
      const totalAbonado = Array.from(empleadosResumen.values()).reduce((sum, e) => round2(sum + e.abonado), 0)
      const totalPendiente = Array.from(empleadosResumen.values()).reduce((sum, e) => round2(sum + e.pendiente), 0)
      const totalAnulado = Array.from(empleadosResumen.values()).reduce((sum, e) => round2(sum + e.anulado), 0)

      doc.setFontSize(9)
      doc.setFont('helvetica', 'bold')
      doc.text('Filtros aplicados', 14, 40)
      doc.setFont('helvetica', 'normal')
      doc.text(`Búsqueda: ${busqueda.trim() || 'Todas'}`, 14, 46)
      doc.text(`Estado: ${estadoFiltro === 'TODOS' ? 'Todos' : estadoFiltro}`, 14, 52)

      autoTable(doc, {
        startY: 60,
        head: [['Resumen', 'Valor']],
        body: [
          ['Empleados con préstamo', String(empleadosResumen.size)],
          ['Préstamos mostrados', String(prestamosBase.length)],
          ['Total prestado', money(totalPrestado)],
          ['Abonos registrados', money(totalAbonado)],
          ['Pendiente por cobrar', money(totalPendiente)],
          ['Cuotas anuladas', money(totalAnulado)],
        ],
        styles: { fontSize: 8 },
        headStyles: { fillColor: [30, 41, 59] },
      })

      const finalYResumen = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 90

      autoTable(doc, {
        startY: finalYResumen + 8,
        head: [['Empleado', 'Préstamos', 'Total prestado', 'Abonos registrados', 'Por cobrar', 'Anulado']],
        body: Array.from(empleadosResumen.values()).map((e) => [
          `${e.codigo} — ${e.nombre}`,
          String(e.prestamos),
          money(e.total),
          money(e.abonado),
          money(e.pendiente),
          money(e.anulado),
        ]),
        styles: { fontSize: 7 },
        headStyles: { fillColor: [51, 65, 85] },
        columnStyles: {
          2: { halign: 'right' },
          3: { halign: 'right' },
          4: { halign: 'right' },
          5: { halign: 'right' },
        },
      })

      const finalYEmpleado = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || finalYResumen + 20

      autoTable(doc, {
        startY: finalYEmpleado + 8,
        head: [['Préstamo', 'Fecha', 'Empleado', 'Monto', 'Abonos registrados', 'Por cobrar', 'Estado', 'Observaciones']],
        body: prestamosBase.map((p) => {
          const r = resumenDePrestamo(p.id)
          return [
            `#${p.id}`,
            formatDate(p.fecha),
            `${p.empleado_codigo} — ${p.empleado_nombre}`,
            money(p.monto_total),
            money(r.aplicado),
            money(r.pendiente),
            p.estado,
            [p.observaciones, (r.totalCuotas !== round2(r.aplicado + r.pendiente + r.anulado)) ? 'Importes protegidos o sin respaldo excluidos del cobro.' : ''].filter(Boolean).join(' / '),
          ]
        }),
        styles: { fontSize: 6.5 },
        headStyles: { fillColor: [30, 41, 59] },
        columnStyles: {
          3: { halign: 'right' },
          4: { halign: 'right' },
          5: { halign: 'right' },
        },
      })

      addPdfFooter(doc)
      doc.save(`reporte_deuda_prestamos_${cleanFilePart(estadoFiltro)}_${fileStamp()}.pdf`)
    } catch (err) {
      console.error(err)
      setMensaje(err instanceof Error ? err.message : 'Error generando reporte general de deuda.')
    } finally {
      setGenerandoPdf(null)
    }
  }

  const generarPDFEmpleado = async (empleadoId: number) => {
    if (loading || !datosValidos || saving) return
    setGenerandoPdf(`empleado-${empleadoId}`)
    setMensaje('')

    try {
      const emp = empleadoMap.get(empleadoId)
      const prestamosEmpleado = prestamos
        .filter((p) => p.empleado_id === empleadoId)
        .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id)

      if (prestamosEmpleado.length === 0) {
        alert('Este empleado no tiene préstamos registrados.')
        return
      }

      const doc = await crearDocumentoPrestamos('REPORTE INDIVIDUAL DE PRÉSTAMOS')
      const empleadoNombre = emp ? `${emp.codigo} — ${emp.nombre_completo}` : `${prestamosEmpleado[0].empleado_codigo} — ${prestamosEmpleado[0].empleado_nombre}`
      const cuotasEmpleado = prestamosEmpleado.flatMap((p) => (cuotasPorPrestamo.get(p.id) || []).map((c) => ({ ...c, prestamo: p })))
      const cuotasAplicadas = cuotasEmpleado.filter(c => c.abonado > 0)
      const cuotasPendientes = cuotasEmpleado.filter(c => c.saldo_habilitado > 0)
      const cuotasAnuladas = cuotasEmpleado.filter((c) => c.estado === 'ANULADA')

      const totalPrestado = prestamosEmpleado.reduce((sum, p) => round2(sum + toNum(p.monto_total)), 0)
      const totalAplicado = cuotasAplicadas.reduce((sum, c) => round2(sum + c.abonado), 0)
      const totalPendiente = cuotasPendientes.reduce((sum, c) => round2(sum + c.saldo_habilitado), 0)
      const totalAnulado = cuotasAnuladas.reduce((sum, c) => round2(sum + toNum(c.monto)), 0)

      doc.setFontSize(9)
      doc.setFont('helvetica', 'bold')
      doc.text('Empleado', 14, 40)
      doc.setFont('helvetica', 'normal')
      doc.text(empleadoNombre, 14, 46)
      doc.text(`Estado actual: ${emp?.estado || 'N/A'}`, 14, 52)

      autoTable(doc, {
        startY: 60,
        head: [['Resumen', 'Valor']],
        body: [
          ['Préstamos registrados', String(prestamosEmpleado.length)],
          ['Total prestado', money(totalPrestado)],
          ['Abonos registrados', money(totalAplicado)],
          ['Pendiente por cobrar', money(totalPendiente)],
          ['Cuotas anuladas', money(totalAnulado)],
        ],
        styles: { fontSize: 8 },
        headStyles: { fillColor: [30, 41, 59] },
      })

      const finalYResumen = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 90

      autoTable(doc, {
        startY: finalYResumen + 8,
        head: [['Préstamo', 'Fecha', 'Monto', 'Cuotas', 'Abonos registrados', 'Por cobrar', 'Estado', 'Observaciones']],
        body: prestamosEmpleado.map((p) => {
          const r = resumenDePrestamo(p.id)
          return [
            `#${p.id}`,
            formatDate(p.fecha),
            money(p.monto_total),
            String((cuotasPorPrestamo.get(p.id) || []).length),
            money(r.aplicado),
            money(r.pendiente),
            p.estado,
            [p.observaciones, (r.totalCuotas !== round2(r.aplicado + r.pendiente + r.anulado)) ? 'Importes protegidos o sin respaldo excluidos del cobro.' : ''].filter(Boolean).join(' / '),
          ]
        }),
        styles: { fontSize: 7 },
        headStyles: { fillColor: [51, 65, 85] },
        columnStyles: {
          2: { halign: 'right' },
          4: { halign: 'right' },
          5: { halign: 'right' },
        },
      })

      const finalYPrestamos = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || finalYResumen + 20

      autoTable(doc, {
        startY: finalYPrestamos + 8,
        head: [['Abonos registrados', 'Préstamo', 'Cuota', 'Período programado', 'Total abonado']],
        body: cuotasAplicadas.length > 0
          ? cuotasAplicadas.map((c) => [estadoCuota(c), `#${c.prestamo.id}`, String(c.numero_cuota), c.periodo_texto, money(c.abonado)])
          : [['Sin abonos registrados', '', '', '', '']],
        styles: { fontSize: 7 },
        headStyles: { fillColor: [5, 150, 105] },
        columnStyles: { 4: { halign: 'right' } },
      })

      const finalYAplicadas = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || finalYPrestamos + 20

      autoTable(doc, {
        startY: finalYAplicadas + 8,
        head: [['Cuotas por cobrar', 'Préstamo', 'Cuota', 'Período programado', 'Saldo']],
        body: cuotasPendientes.length > 0
          ? cuotasPendientes.map((c) => [estadoCuota(c), `#${c.prestamo.id}`, String(c.numero_cuota), c.periodo_texto, money(c.saldo_habilitado)])
          : [['Sin cuotas pendientes', '', '', '', '']],
        styles: { fontSize: 7 },
        headStyles: { fillColor: [185, 28, 28] },
        columnStyles: { 4: { halign: 'right' } },
      })

      const cuotasProtegidas = cuotasEmpleado.filter(c => c.clasificacion === 'HISTORICA_PENDIENTE_PROTEGIDA_NO_COBRAR' || c.clasificacion === 'HISTORICA_APLICADA_SIN_TRAZA_NO_COBRAR')
      if (cuotasProtegidas.length) {
        const y = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 100
        autoTable(doc, { startY: y + 8, head: [['Cuotas excluidas del cobro', 'Préstamo', 'Cuota', 'Monto original']],
          body: cuotasProtegidas.map(c => [estadoCuota(c), `#${c.prestamo.id}`, String(c.numero_cuota), money(c.monto)]), styles: { fontSize: 7 } })
      }
      addPdfFooter(doc)
      const codigo = emp?.codigo || prestamosEmpleado[0].empleado_codigo || String(empleadoId)
      doc.save(`reporte_prestamos_${cleanFilePart(codigo)}_${fileStamp()}.pdf`)
    } catch (err) {
      console.error(err)
      setMensaje(err instanceof Error ? err.message : 'Error generando reporte individual.')
    } finally {
      setGenerandoPdf(null)
    }
  }

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div className="flex items-center gap-4">
          <img src={RRHH_LOGO_URL} alt="Logo Tech Nine" className="h-14" />
          <div>
            <h1 className="text-2xl font-bold">Recursos Humanos — Préstamos</h1>
            <p className="text-sm text-slate-600">Registro de préstamos, programación de cuotas y saldos.</p>
          </div>
        </div>
        <Link href="/rrhh" className="bg-slate-700 hover:bg-slate-800 text-white px-4 py-2 rounded">
          Volver a RRHH
        </Link>
      </div>

      {mensaje && <div className="border rounded p-3 mb-4 text-sm bg-slate-50">{mensaje}</div>}

      <section className="border rounded p-4 bg-white mb-4">
        <h2 className="font-semibold mb-4">Nuevo préstamo</h2>
        <div className="grid md:grid-cols-4 gap-3">
          <div className="md:col-span-2">
            <label className="block text-sm font-semibold mb-1">Empleado</label>
            <select
              value={form.empleado_id}
              onChange={(e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, empleado_id: e.target.value })}
              className="w-full border p-2"
            >
              <option value="">Selecciona empleado</option>
              {empleados
                .filter((e) => e.estado === 'ACTIVO')
                .map((e) => (
                  <option key={e.id} value={e.id}>{e.codigo} — {e.nombre_completo}</option>
                ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">Fecha</label>
            <input type="date" value={form.fecha} onChange={(e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, fecha: e.target.value })} className="w-full border p-2" />
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">Monto total</label>
            <input type="number" step="0.01" value={form.monto_total} onChange={(e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, monto_total: e.target.value })} className="w-full border p-2" />
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">Número de cuotas</label>
            <input type="number" min="1" step="1" value={form.numero_cuotas} onChange={(e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, numero_cuotas: e.target.value })} className="w-full border p-2" />
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">Inicio año</label>
            <input type="number" value={form.inicio_anio} onChange={(e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, inicio_anio: e.target.value })} className="w-full border p-2" />
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">Inicio mes</label>
            <select value={form.inicio_mes} onChange={(e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, inicio_mes: e.target.value })} className="w-full border p-2">
              {Array.from({ length: 12 }).map((_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-sm font-semibold mb-1">Inicio quincena</label>
            <select value={form.inicio_quincena} onChange={(e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, inicio_quincena: e.target.value })} className="w-full border p-2">
              <option value="1">1 al 15</option>
              <option value="2">16 al 30</option>
            </select>
          </div>
          <div className="md:col-span-4">
            <label className="block text-sm font-semibold mb-1">Observaciones</label>
            <textarea value={form.observaciones} onChange={(e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, observaciones: e.target.value })} className="w-full border p-2" rows={3} />
          </div>
        </div>

        <div className="mt-4 flex gap-2">
          <button type="button" onClick={guardarPrestamo} disabled={saving || loading || !datosValidos} className="bg-blue-600 hover:bg-blue-700 disabled:bg-slate-400 text-white px-4 py-2 rounded">
            {saving ? 'Guardando...' : 'Crear préstamo y cuotas'}
          </button>
          <button type="button" onClick={() => setForm(emptyForm())} className="bg-slate-200 px-4 py-2 rounded">
            Limpiar
          </button>
        </div>
      </section>

      <section className="border rounded p-4 bg-white">
        <h2 className="font-semibold mb-4">Préstamos registrados</h2>

        <div className="grid md:grid-cols-4 gap-3 mb-4">
          <input value={busqueda} onChange={(e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setBusqueda(e.target.value)} placeholder="Empleado, código o # de préstamo" className="border p-2 md:col-span-2" />
          <select value={estadoFiltro} onChange={(e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setEstadoFiltro(e.target.value)} className="border p-2">
            <option value="TODOS">Todos</option>
            <option value="ACTIVO">Activos</option>
            <option value="PAGADO">Pagados</option>
            <option value="ANULADO">Anulados</option>
          </select>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void cargarPrestamos()} disabled={loading || saving} className="bg-blue-600 text-white px-4 py-2 rounded">Actualizar</button>
            <button
              type="button"
              onClick={generarPDFGeneralDeuda}
              disabled={generandoPdf === 'general' || loading || saving || !datosValidos || prestamosFiltrados.length === 0}
              className="bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 text-white px-4 py-2 rounded"
            >
              {generandoPdf === 'general' ? 'Generando...' : 'Reporte deuda PDF'}
            </button>
          </div>
        </div>

        <div className="grid md:grid-cols-4 gap-3 mb-4">
          <div className="border rounded p-3"><div className="text-xs">Registros</div><div className="font-bold">{datosValidos ? prestamosFiltrados.length : '—'}</div></div>
          <div className="border rounded p-3"><div className="text-xs">Pendiente por cobrar</div><div className="font-bold text-red-600">{datosValidos ? money(resumen.pendiente) : '—'}</div></div>
          <div className="border rounded p-3"><div className="text-xs">Abonos registrados</div><div className="font-bold text-emerald-700">{datosValidos ? money(resumen.abonado) : '—'}</div></div>
          <div className="border rounded p-3"><div className="text-xs">Total de préstamos</div><div className="font-bold">{datosValidos ? money(resumen.total) : '—'}</div></div>
        </div>

        <div className="overflow-auto border rounded">
          <table className="w-full text-sm border-collapse">
            <thead className="bg-slate-200">
              <tr>
                <th className="border p-2 text-left">ID</th>
                <th className="border p-2 text-left">Empleado</th>
                <th className="border p-2 text-left">Fecha</th>
                <th className="border p-2 text-right">Monto</th>
                <th className="border p-2 text-center">Cuotas</th>
                <th className="border p-2 text-left">Estado</th>
                <th className="border p-2 text-left">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {datosValidos && prestamosFiltrados.map((p) => {
                const cuotasPrestamo = cuotasPorPrestamo.get(p.id) || []
                const r = resumenCuotas(cuotasPrestamo)
                const puedeAnular = p.estado === 'ACTIVO' && cuotasPrestamo.length > 0 && cuotasPrestamo.every(c => c.estado === 'PENDIENTE' && c.abonado === 0 && c.clasificacion === 'PENDIENTE_SIN_ABONOS')
                const tieneProtegidas = cuotasPrestamo.some(c => c.clasificacion === 'HISTORICA_PENDIENTE_PROTEGIDA_NO_COBRAR' || c.clasificacion === 'HISTORICA_APLICADA_SIN_TRAZA_NO_COBRAR')
                return (
                  <tr key={p.id} className={prestamoSeleccionado === p.id ? 'bg-blue-50' : ''}>
                    <td className="border p-2">#{p.id}</td>
                    <td className="border p-2">
                      <div className="font-semibold">{p.empleado_codigo}</div>
                      <div>{p.empleado_nombre}</div>
                      {p.observaciones && <div className="text-xs text-slate-500">{p.observaciones}</div>}
                    </td>
                    <td className="border p-2">{p.fecha}</td>
                    <td className="border p-2 text-right">
                      <div className="font-semibold">{money(p.monto_total)}</div>
                      <div className="text-xs text-red-600">Por cobrar: {money(r.pendiente)}</div>
                      <div className="text-xs text-emerald-700">Abonado: {money(r.aplicado)}</div>
                      {tieneProtegidas && <div className="text-xs text-slate-500">Incluye cuotas excluidas del cobro</div>}
                    </td>
                    <td className="border p-2 text-center">{cuotasPrestamo.length}</td>
                    <td className="border p-2">{p.estado}</td>
                    <td className="border p-2">
                      <div className="flex flex-wrap gap-1">
                        <button type="button" onClick={() => setPrestamoSeleccionado(prestamoSeleccionado === p.id ? null : p.id)} className="bg-slate-700 text-white px-2 py-1 rounded text-xs">Cuotas</button>
                        <button type="button" onClick={() => generarPDFEmpleado(p.empleado_id)} disabled={generandoPdf === `empleado-${p.empleado_id}` || loading || saving || !datosValidos} className="bg-blue-600 disabled:bg-slate-400 text-white px-2 py-1 rounded text-xs">PDF empleado</button>
                        {puedeAnular && <button type="button" onClick={() => anularPrestamo(p)} disabled={saving || loading || !datosValidos} className="bg-orange-600 disabled:bg-slate-400 text-white px-2 py-1 rounded text-xs">Anular sin abonos</button>}
                      </div>
                    </td>
                  </tr>
                )
              })}
              {!loading && datosValidos && prestamosFiltrados.length === 0 && (
                <tr><td colSpan={7} className="p-4 text-slate-600">No hay préstamos con los filtros aplicados.</td></tr>
              )}
              {loading && <tr><td colSpan={7} className="p-4">Cargando...</td></tr>}
            </tbody>
          </table>
        </div>

        {datosValidos && prestamoSeleccionado && (
          <div className="mt-4 border rounded p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="font-semibold">Cuotas del préstamo #{prestamoSeleccionado}</h3>
                <p className="text-xs text-slate-600">Los cambios de programación no registran pagos. Las cuotas con abonos o protegidas no se editan.</p>
              </div>
              {prestamos.find((p) => p.id === prestamoSeleccionado)?.estado === 'ACTIVO' && (
                <button type="button" onClick={() => guardarCuotasPrestamo(prestamoSeleccionado)} disabled={saving || loading || !datosValidos || !huboCambios || diferenciaProgramada !== 0} className="bg-blue-600 disabled:bg-slate-400 text-white px-3 py-2 rounded text-xs">{saving ? 'Guardando...' : 'Guardar cambios de cuotas'}</button>
              )}
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-1 mb-3 text-xs">
              <span>Capital original: <strong>{money(seleccionado?.monto_total)}</strong></span>
              <span>Total programado: <strong>{money(totalProgramado)}</strong></span>
              {diferenciaProgramada !== 0 && <span className="text-red-700 font-semibold">{diferenciaProgramada > 0 ? 'Exceso' : 'Falta por distribuir'}: {money(Math.abs(diferenciaProgramada))}</span>}
            </div>
            <div className="overflow-auto">
              <table className="w-full text-sm border-collapse">
                <thead className="bg-slate-200">
                  <tr>
                    <th className="border p-2">Cuota</th>
                    <th className="border p-2">Período</th>
                    <th className="border p-2">Monto original</th>
                    <th className="border p-2">Abonos</th>
                    <th className="border p-2">Saldo por cobrar registrado</th>
                    <th className="border p-2">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {(cuotasPorPrestamo.get(prestamoSeleccionado) || []).map((c) => {
                    const edit = editCuotas[c.id]
                    const editable = datosValidos && !loading && c.estado === 'PENDIENTE' && c.clasificacion === 'PENDIENTE_SIN_ABONOS' && prestamos.some((p) => p.id === c.prestamo_id && p.estado === 'ACTIVO')
                    return (
                      <tr key={c.id}>
                        <td className="border p-2 text-center">{c.numero_cuota}</td>
                        <td className="border p-2">
                          {!editable ? <span className="text-slate-600 text-xs">{c.periodo_texto}</span> : (
                            <select value={edit?.periodo_id || ''} disabled={saving} onChange={(e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => actualizarEditCuota(c.id, { periodo_id: e.target.value })} className="w-full border p-1 disabled:bg-slate-100">
                              <option value="" disabled>Selecciona quincena</option>
                              {periodos.filter(p => Number(p.id) === Number(c.periodo_id) || (p.estado === 'ABIERTO' && !!seleccionado && p.fecha_fin >= seleccionado.fecha && !periodosCerrados.has(`${seleccionado.empleado_id}:${p.id}`))).map(p => <option key={p.id} value={p.id}>{periodoLabel(p)}{p.estado !== 'ABIERTO' ? ` [${p.estado}]` : ''}</option>)}
                            </select>
                          )}
                        </td>
                        <td className="border p-2">
                          <input type="number" min="0.01" step="0.01" disabled={!editable || saving} value={edit?.monto ?? ''} onChange={(e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => actualizarEditCuota(c.id, { monto: e.target.value })} className="w-full border p-1 text-right disabled:bg-slate-100" />
                        </td>
                        <td className="border p-2 text-right whitespace-nowrap">{money(c.abonado)}</td>
                        <td className="border p-2 text-right whitespace-nowrap">{money(c.saldo_habilitado)}
                          {c.clasificacion === 'HISTORICA_PENDIENTE_PROTEGIDA_NO_COBRAR' && <div className="text-xs text-slate-500">Protegido: {money(saldoPendienteNominal(c))}</div>}
                        </td>
                        <td className="border p-2">
                          <span className="font-medium">{estadoCuota(c)}</span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
