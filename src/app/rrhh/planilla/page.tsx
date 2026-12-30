
'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { supabase } from '@/lib/supabaseClient'

type Empleado = {
  id: number
  codigo: string
  nombre_completo: string
  salario_base: number
  bono_produccion_diario: number
  cliente_id: number | null
  fecha_ingreso: string
  fecha_baja: string | null
  estado: 'ACTIVO' | 'BAJA'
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

type DocumentoSalida = {
  id: number
  empleado_id: number
  tipo_finiquito: string
  fecha_salida: string
  monto_total: number | string
}

type SaldoCliente = {
  cliente_id: number
  cliente: string | null
  saldo_ventas: number
  saldo_granja: number
  saldo_total: number
}

type PlanillaGuardada = {
  id: number
  periodo_id: number
  empleado_id: number
  updated_at: string
  salario_base: number
  salario_diario: number
  hora_normal: number
  dias_trabajados: number
  horas_extra: number
  valor_hora_extra: number
  salario_ordinario: number
  monto_horas_extra: number
  bono_produccion_diario: number
  bono_produccion_total: number
  bonificacion_ley: number
  otros_bonos: number
  igss: number
  irtra: number
  anticipos: number
  prestamos: number
  descuentos_ventas: number
  descuentos_manual: number
  total_devengado: number
  total_descuentos: number
  liquido_pagar: number
  estado: 'PENDIENTE' | 'PAGADO' | 'ANULADO'
  fecha_pago: string | null
  observaciones: string | null
}

type FichaReporteGuardada = {
  id: number
  empleado_id: number
  updated_at: string
  estado: PlanillaGuardada['estado']
  dias_trabajados: number
  horas_extra: number
  total_devengado: number
  total_descuentos: number
  liquido_pagar: number
  rrhh_planilla_area_costo: {
    area_id: number
    porcentaje: number
    monto: number
    rrhh_areas: { nombre: string } | null
  }[]
}

const centavos = (valor: number | string) => {
  if (valor == null || String(valor).trim() === '' || !Number.isFinite(Number(valor))) {
    throw new Error('La ficha contiene un importe guardado inválido.')
  }
  const cents = Math.round(Number(valor) * 100)
  if (!Number.isSafeInteger(cents)) throw new Error('Importe fuera de rango.')
  return cents
}

const resumirCostosGuardados = (fichas: FichaReporteGuardada[]) => {
  const porArea = new Map<number, { nombre: string; monto: number }>()
  let distribuido = 0
  let sinAsignar = 0
  let diferencia = 0
  let fichasSinAsignar = 0
  let fichasConDiferencia = 0
  for (const f of fichas) {
    if (f.estado === 'ANULADO') continue
    if (!Array.isArray(f.rrhh_planilla_area_costo)) throw new Error(`No se pudo leer la distribución de la ficha #${f.id}.`)
    let subtotal = 0
    let porcentaje = 0
    for (const d of f.rrhh_planilla_area_costo) {
      const monto = centavos(d.monto)
      const pct = centavos(d.porcentaje)
      if (pct < 0 || pct > 10000) throw new Error(`Porcentaje inválido en ficha #${f.id}.`)
      porcentaje += pct
      subtotal += monto
      if (pct === 0 && monto === 0) continue
      const id = Number(d.area_id)
      const area = porArea.get(id) || { nombre: d.rrhh_areas?.nombre || `Área #${id}`, monto: 0 }
      area.monto += monto
      porArea.set(id, area)
    }
    distribuido += subtotal
    const liquido = centavos(f.liquido_pagar)
    const restante = liquido - subtotal
    if (porcentaje < 10000) {
      // Separar lo que no tiene porcentaje asignado de diferencias en los importes guardados.
      const noAsignado = Math.round(liquido * (10000 - porcentaje) / 10000)
      sinAsignar += noAsignado
      fichasSinAsignar++
      const diferenciaFicha = restante - noAsignado
      diferencia += diferenciaFicha
      if (diferenciaFicha !== 0) fichasConDiferencia++
    } else {
      diferencia += restante
      if (restante !== 0 || porcentaje !== 10000) fichasConDiferencia++
    }
  }
  return {
    areas: Array.from(porArea.values()).sort((a, b) => a.nombre.localeCompare(b.nombre)),
    distribuido, sinAsignar, diferencia, fichasSinAsignar, fichasConDiferencia,
  }
}

type PlanillaRow = {
  id: number | null
  revision: string | null
  empleado_id: number
  codigo: string
  nombre: string
  cliente_id: number | null
  saldo_cliente: number
  saldo_ventas: number
  saldo_granja: number
  salario_base: string
  salario_diario: number
  hora_normal: number
  dias_trabajados: string
  horas_extra: string
  valor_hora_extra: number
  salario_ordinario: number
  monto_horas_extra: number
  bono_produccion_diario: string
  bono_produccion_total: number
  bonificacion_ley: string
  otros_bonos: string
  igss: string
  irtra: string
  anticipos: string
  prestamos: string
  descuentos_ventas: string
  descuentos_manual: string
  total_devengado: number
  total_descuentos: number
  liquido_pagar: number
  estado: 'PENDIENTE' | 'PAGADO' | 'ANULADO'
  fecha_pago: string
  observaciones: string
}

type CuotaPrestamoParcial = {
  cuota_id: number
  empleado_id: number
  saldo_disponible: number
  abonar: number
  origen_fecha_inicio: string | null
}

type PropuestaGuardada = {
  ficha_id: number
  empleado_id: number
  cuota_id: number
  monto_propuesto: number
}

type Parametros = {
  horasDia: number
  multiplicadorHoraExtra: number
  bonificacionLeyMensual: number
  igssPorcentaje: number
  irtraPorcentaje: number
}

type AutoTableDoc = jsPDF & {
  lastAutoTable?: { finalY: number }
}

const defaultParametros: Parametros = {
  horasDia: 8,
  multiplicadorHoraExtra: 1.5,
  bonificacionLeyMensual: 250,
  igssPorcentaje: 5.5,
  irtraPorcentaje: 1.5,
}

const toNum = (value: string | number | null | undefined) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

const money = (value: string | number | null | undefined) => `Q${toNum(value).toFixed(2)}`

const safeFilePart = (value: string | number | null | undefined) => {
  const cleaned = String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')

  return cleaned || 'sin_nombre'
}

const fichaPlanillaFileName = (row: PlanillaRow, planillaId: number | null, anio: string, mes: string, quincena: string) => {
  const idParte = planillaId ? `ID${planillaId}` : 'ID_sin_guardar'
  const periodoParte = `${anio}_${String(mes).padStart(2, '0')}_Q${quincena}`

  return `ficha_planilla_${idParte}_${safeFilePart(row.nombre)}_${safeFilePart(row.codigo)}_${periodoParte}.pdf`
}

const monthISO = (anio: number, mes: number, dia: number) => {
  const m = String(mes).padStart(2, '0')
  const d = String(dia).padStart(2, '0')
  return `${anio}-${m}-${d}`
}

const lastDayOfMonth = (anio: number, mes: number) => new Date(anio, mes, 0).getDate()

const parseDateOnly = (value: string) => {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day)
}

const dateOnlyToISO = (date: Date) => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const maxDateOnly = (a: string, b: string) => dateOnlyToISO(parseDateOnly(a) > parseDateOnly(b) ? parseDateOnly(a) : parseDateOnly(b))
const minDateOnly = (a: string, b: string) => dateOnlyToISO(parseDateOnly(a) < parseDateOnly(b) ? parseDateOnly(a) : parseDateOnly(b))

const diasEntreInclusivo = (inicio: string, fin: string) => {
  const start = parseDateOnly(inicio).getTime()
  const end = parseDateOnly(fin).getTime()
  const days = Math.floor((end - start) / 86400000) + 1
  return Number.isFinite(days) ? Math.max(0, days) : 0
}

const calcularDiasEmpleadoEnPeriodo = (empleado: Empleado, fechaInicio: string, fechaFin: string) => {
  if (!empleado.fecha_ingreso) return 15

  const inicioReal = maxDateOnly(fechaInicio, empleado.fecha_ingreso)
  const finReal = empleado.fecha_baja ? minDateOnly(fechaFin, empleado.fecha_baja) : fechaFin
  const dias = diasEntreInclusivo(inicioReal, finReal)

  return Math.min(15, Math.max(0, dias))
}

const calcularFechasPeriodo = (anio: number, mes: number, quincena: number) => {
  if (quincena === 1) {
    return {
      fechaInicio: monthISO(anio, mes, 1),
      fechaFin: monthISO(anio, mes, 15),
      etiqueta: `1 al 15/${String(mes).padStart(2, '0')}/${anio}`,
    }
  }

  const diaFin = Math.min(30, lastDayOfMonth(anio, mes))

  return {
    fechaInicio: monthISO(anio, mes, 16),
    fechaFin: monthISO(anio, mes, diaFin),
    etiqueta: `16 al 30/${String(mes).padStart(2, '0')}/${anio}`,
  }
}

const calcularFila = (row: PlanillaRow, parametros: Parametros) => {
  const salarioBase = toNum(row.salario_base)
  const salarioDiario = round2(salarioBase / 30)
  const horaNormal = round2(salarioDiario / parametros.horasDia)
  const dias = toNum(row.dias_trabajados)
  const horasExtra = toNum(row.horas_extra)
  const valorHoraExtra = round2(horaNormal * parametros.multiplicadorHoraExtra)
  const salarioOrdinario = round2(salarioDiario * dias)
  const montoHorasExtra = round2(valorHoraExtra * horasExtra)
  const bonoDiario = toNum(row.bono_produccion_diario)
  const bonoProduccion = round2(bonoDiario * dias)
  const bonificacionLey = toNum(row.bonificacion_ley)
  const otrosBonos = toNum(row.otros_bonos)
  const igss = toNum(row.igss)
  const irtra = toNum(row.irtra)
  const anticipos = toNum(row.anticipos)
  const prestamos = toNum(row.prestamos)
  const ventas = toNum(row.descuentos_ventas)
  const manual = toNum(row.descuentos_manual)

  const totalDevengado = round2(
    salarioOrdinario + montoHorasExtra + bonoProduccion + bonificacionLey + otrosBonos
  )

  const totalDescuentos = round2(igss + irtra + anticipos + prestamos + ventas + manual)
  const liquido = round2(totalDevengado - totalDescuentos)

  return {
    ...row,
    salario_diario: salarioDiario,
    hora_normal: horaNormal,
    valor_hora_extra: valorHoraExtra,
    salario_ordinario: salarioOrdinario,
    monto_horas_extra: montoHorasExtra,
    bono_produccion_total: bonoProduccion,
    total_devengado: totalDevengado,
    total_descuentos: totalDescuentos,
    liquido_pagar: liquido,
  }
}

const getLogoDataUrl = async () => {
  const response = await fetch('/Logo%20Tech%209_Fondo%20Transparente.png')
  const blob = await response.blob()

  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => resolve(String(reader.result))
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}

const addHeader = async (doc: jsPDF, titulo: string) => {
  try {
    const logo = await getLogoDataUrl()
    doc.addImage(logo, 'PNG', 14, 8, 28, 20)
  } catch {
    doc.setFontSize(9)
    doc.text('TECH NINE', 14, 15)
  }

  doc.setFontSize(15)
  doc.setFont('helvetica', 'bold')
  doc.text(titulo, 105, 18, { align: 'center' })
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8)
  doc.text(`Generado: ${new Date().toLocaleString()}`, 196, 12, { align: 'right' })
}

export default function RrhhPlanillaPage() {
  const now = new Date()

  const [anio, setAnio] = useState(String(now.getFullYear()))
  const [mes, setMes] = useState(String(now.getMonth() + 1))
  const [quincena, setQuincena] = useState<'1' | '2'>(now.getDate() <= 15 ? '1' : '2')

  const [periodo, setPeriodo] = useState<Periodo | null>(null)
  const [filas, setFilas] = useState<PlanillaRow[]>([])
  const [parametros, setParametros] = useState<Parametros>(defaultParametros)
  const [cuotasPrestamoPorEmpleado, setCuotasPrestamoPorEmpleado] =
    useState<Record<number, CuotaPrestamoParcial[]>>({})

  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [savingFichaEmpleadoId, setSavingFichaEmpleadoId] = useState<number | null>(null)
  const [pagandoEmpleadoId, setPagandoEmpleadoId] = useState<number | null>(null)
  const [dirtyIds, setDirtyIds] = useState<number[]>([])
  const [anticiposDisponibles, setAnticiposDisponibles] = useState<Map<number, number>>(new Map())
  const [documentosSalida, setDocumentosSalida] = useState<DocumentoSalida[]>([])
  const [periodoCargado, setPeriodoCargado] = useState('')
  const periodoSeleccionado = `${anio}-${mes}-${quincena}`
  const mismoPeriodo = periodoCargado === periodoSeleccionado
  const [mensaje, setMensaje] = useState('')
  const [busquedaEmpleado, setBusquedaEmpleado] = useState('')
  const [estadoFiltro, setEstadoFiltro] = useState<'TODOS' | 'PENDIENTE' | 'PAGADO' | 'ANULADO'>('TODOS')

  const fechas = useMemo(() => {
    return calcularFechasPeriodo(Number(anio), Number(mes), Number(quincena))
  }, [anio, mes, quincena])

  const resumen = useMemo(() => {
    return filas.reduce(
      (acc, row) => {
        if (row.estado === 'ANULADO') return acc
        acc.devengado += row.total_devengado
        acc.descuentos += row.total_descuentos
        acc.liquido += row.liquido_pagar
        acc.empleados += 1
        if (row.estado === 'PAGADO') acc.pagados += 1
        if (row.estado === 'PENDIENTE') acc.pendientes += 1
        return acc
      },
      { empleados: 0, pagados: 0, pendientes: 0, devengado: 0, descuentos: 0, liquido: 0 }
    )
  }, [filas])

  const filasVisibles = useMemo(() => {
    const q = busquedaEmpleado.trim().toLowerCase()

    return filas.filter((row) => {
      const matchTexto = !q
        || row.codigo.toLowerCase().includes(q)
        || row.nombre.toLowerCase().includes(q)
        || String(row.empleado_id).includes(q)

      const matchEstado = estadoFiltro === 'TODOS' || row.estado === estadoFiltro

      return matchTexto && matchEstado
    })
  }, [filas, busquedaEmpleado, estadoFiltro])

  const documentosPorEmpleado = useMemo(() => {
    const map = new Map<number, DocumentoSalida[]>()
    for (const doc of documentosSalida) {
      const id = Number(doc.empleado_id)
      map.set(id, [...(map.get(id) || []), doc])
    }
    return map
  }, [documentosSalida])

  const filasConDocumento = useMemo(() => filas.filter(row =>
    row.estado === 'PENDIENTE' && documentosPorEmpleado.has(row.empleado_id)
  ), [filas, documentosPorEmpleado])

  // Un documento emitido es una alerta de posible solapamiento, no prueba de pago.
  const consultarDocumentosSalida = async (ids: number[]): Promise<DocumentoSalida[]> => {
    if (ids.length === 0) return []
    // Incluir el último día calendario (también el 31) sin cambiar el cálculo salarial.
    const fin = quincena === '1' ? fechas.fechaFin : monthISO(Number(anio), Number(mes), lastDayOfMonth(Number(anio), Number(mes)))
    const { data, error } = await supabase
      .from('rrhh_finiquitos')
      .select('id,empleado_id,tipo_finiquito,fecha_salida,monto_total')
      .eq('estado', 'EMITIDO')
      .in('empleado_id', ids)
      .gte('fecha_salida', fechas.fechaInicio)
      .lte('fecha_salida', fin)
      .order('id', { ascending: true })
    if (error) throw new Error(`No se pudo verificar los documentos de salida: ${error.message}`)
    return (data || []) as DocumentoSalida[]
  }

  const cargarCatalogos = async () => {
    setMensaje('')

    const [empRes, paramsRes] = await Promise.all([
      supabase
        .from('rrhh_empleados')
        .select('id,codigo,nombre_completo,salario_base,bono_produccion_diario,cliente_id,fecha_ingreso,fecha_baja,estado')
        .lte('fecha_ingreso', fechas.fechaFin)
        .or(`fecha_baja.is.null,fecha_baja.gte.${fechas.fechaInicio}`)
        .order('codigo', { ascending: true }),

      supabase
        .from('rrhh_parametros')
        .select('clave,valor')
        .eq('activo', true),
    ])

    if (empRes.error) throw new Error(`Error cargando empleados: ${empRes.error.message}`)
    if (paramsRes.error) throw new Error(`Error cargando parámetros: ${paramsRes.error.message}`)
    const next = { ...defaultParametros }
    if (paramsRes.data) {
      paramsRes.data.forEach((p) => {
        const value = toNum(p.valor)
        if (p.clave === 'HORAS_DIA') next.horasDia = value || defaultParametros.horasDia
        if (p.clave === 'MULTIPLICADOR_HORA_EXTRA') {
          next.multiplicadorHoraExtra = value || defaultParametros.multiplicadorHoraExtra
        }
        if (p.clave === 'BONIFICACION_LEY_MENSUAL') next.bonificacionLeyMensual = value
        if (p.clave === 'IGSS_PORCENTAJE') next.igssPorcentaje = value
        if (p.clave === 'IRTRA_PORCENTAJE') next.irtraPorcentaje = value
      })

      setParametros(next)
    }

    return {
      empleadosList: (empRes.data || []) as Empleado[],
      parametrosActuales: next,
    }
  }

  // Consultar una planilla NUNCA crea ni reabre un período.
  const obtenerPeriodoSoloLectura = async (): Promise<Periodo | null> => {
    const { data, error } = await supabase
      .from('rrhh_periodos_planilla')
      .select('id,anio,mes,quincena,fecha_inicio,fecha_fin,estado')
      .eq('anio', Number(anio))
      .eq('mes', Number(mes))
      .eq('quincena', Number(quincena))
      .maybeSingle()

    if (error) throw new Error(`Error consultando período: ${error.message}`)
    const p = (data as Periodo | null) || null
    setPeriodo(p)
    return p
  }

  const cargarSaldosCliente = async (empleadosList: Empleado[]) => {
    const clienteIds = empleadosList
      .map((e) => e.cliente_id)
      .filter((id): id is number => id !== null && id !== undefined)

    if (clienteIds.length === 0) return new Map<number, SaldoCliente>()

    const { data, error } = await supabase
      .from('rrhh_v_cliente_saldo_total')
      .select('cliente_id,cliente,saldo_ventas,saldo_granja,saldo_total')
      .in('cliente_id', clienteIds)

    if (error) throw new Error(`Error cargando saldos de clientes: ${error.message}`)

    const map = new Map<number, SaldoCliente>()
    ;((data || []) as SaldoCliente[]).forEach((s) => map.set(Number(s.cliente_id), s))
    return map
  }

  const cargarAnticipos = async (empleadosList: Empleado[]) => {
    const ids = empleadosList.map((e) => e.id)
    if (ids.length === 0) return new Map<number, number>()

    const { data, error } = await supabase.rpc('rrhh_anticipos_elegibles', {
      p_fecha_fin: fechas.fechaFin,
      p_empleados: ids,
      p_fecha_pago: null,
    })
    if (error) throw new Error(`Error cargando anticipos: ${error.message}`)
    const resultado = new Map<number, number>()
    ;((data || []) as { anticipo_id: number; empleado_id: number; saldo: number }[]).forEach((a) => {
      const saldo = round2(toNum(a.saldo))
      if (saldo < 0) throw new Error(`Anticipo #${a.anticipo_id} con saldo inválido.`)
      const empleadoId = Number(a.empleado_id)
      resultado.set(empleadoId, round2((resultado.get(empleadoId) || 0) + saldo))
    })

    return resultado
  }

  // Esta misma seleccion de cuotas se utiliza en la funcion SQL de confirmar pago.
  // No se reescriben periodos historicos ni se incluyen cuotas de fichas PAGADAS.
  const cargarCuotasAuto = async (empleadosList: Empleado[]) => {
    const prestamos = new Map<number, number>()
    const ventas = new Map<number, number>()
    if (empleadosList.length === 0) return { prestamos, ventas, atrasadas: 0, cuotas: [] as CuotaPrestamoParcial[] }

    const { data, error } = await supabase.rpc('rrhh_cuotas_auto_elegibles', {
      p_anio: Number(anio),
      p_mes: Number(mes),
      p_quincena: Number(quincena),
    })
    if (error) throw new Error(`Error consultando cuotas dinámicas: ${error.message}`)

    const ids = new Set(empleadosList.map(e => e.id))
    let atrasadas = 0
    const cuotas: CuotaPrestamoParcial[] = []
    for (const cuota of (data || []) as Array<{
      empleado_id: number; tipo: string; cuota_id: number;
      monto: number; periodo_origen_id: number | null;
      origen_fecha_inicio: string | null
    }>) {
      // La confirmacion SQL excluye las cuotas sin periodo original.
      // La pantalla DEBE hacer lo mismo para evitar cobrar un total diferente.
      if (cuota.periodo_origen_id == null || cuota.origen_fecha_inicio == null) continue
      const id = Number(cuota.empleado_id)
      if (!ids.has(id)) continue
      const monto = toNum(cuota.monto)
      if (monto <= 0) throw new Error(`Cuota ${cuota.tipo} #${cuota.cuota_id} sin importe válido.`)
      if (cuota.origen_fecha_inicio < fechas.fechaInicio) atrasadas++
      if (cuota.tipo === 'PRESTAMO') {
        cuotas.push({
          cuota_id: Number(cuota.cuota_id),
          empleado_id: id,
          saldo_disponible: round2(monto),
          abonar: round2(monto),
          origen_fecha_inicio: cuota.origen_fecha_inicio,
        })
        prestamos.set(id, round2((prestamos.get(id) || 0) + monto))
      } else if (cuota.tipo === 'VENTA_EMPLEADO') {
        ventas.set(id, round2((ventas.get(id) || 0) + monto))
      } else {
        throw new Error(`Tipo de cuota no reconocido: ${cuota.tipo}`)
      }
    }
    return { prestamos, ventas, atrasadas, cuotas }
  }

  const crearFilaInicial = (
    emp: Empleado,
    saldoMap: Map<number, SaldoCliente>,
    anticiposMap: Map<number, number>,
    prestamosMap: Map<number, number>,
    ventasCuotasMap: Map<number, number>,
    params: Parametros
  ) => {
    const salarioDiario = round2(toNum(emp.salario_base) / 30)
    const horaNormal = round2(salarioDiario / params.horasDia)
    const dias = calcularDiasEmpleadoEnPeriodo(emp, fechas.fechaInicio, fechas.fechaFin)
    const bonoLey = quincena === '2' ? params.bonificacionLeyMensual : 0
    const igss = quincena === '2'
      ? round2(toNum(emp.salario_base) * (params.igssPorcentaje / 100))
      : 0
    const irtra = quincena === '2'
      ? round2(toNum(emp.salario_base) * (params.irtraPorcentaje / 100))
      : 0
    const saldo = emp.cliente_id ? saldoMap.get(emp.cliente_id) : undefined

    return calcularFila(
      {
        id: null,
        revision: null,
        empleado_id: emp.id,
        codigo: emp.codigo,
        nombre: emp.nombre_completo,
        cliente_id: emp.cliente_id,
        saldo_cliente: round2(toNum(saldo?.saldo_total)),
        saldo_ventas: round2(toNum(saldo?.saldo_ventas)),
        saldo_granja: round2(toNum(saldo?.saldo_granja)),
        salario_base: String(toNum(emp.salario_base)),
        salario_diario: salarioDiario,
        hora_normal: horaNormal,
        dias_trabajados: String(dias),
        horas_extra: '0',
        valor_hora_extra: round2(horaNormal * params.multiplicadorHoraExtra),
        salario_ordinario: 0,
        monto_horas_extra: 0,
        bono_produccion_diario: String(toNum(emp.bono_produccion_diario)),
        bono_produccion_total: 0,
        bonificacion_ley: String(bonoLey),
        otros_bonos: '0',
        igss: String(igss),
        irtra: String(irtra),
        anticipos: String(anticiposMap.get(emp.id) || 0),
        prestamos: String(prestamosMap.get(emp.id) || 0),
        descuentos_ventas: String(ventasCuotasMap.get(emp.id) || 0),
        descuentos_manual: '0',
        total_devengado: 0,
        total_descuentos: 0,
        liquido_pagar: 0,
        estado: 'PENDIENTE',
        fecha_pago: '',
        observaciones:
          dias < 15
            ? `Ingreso/baja parcial en período. Días calculados: ${dias}.`
            : '',
      },
      params
    )
  }

  const generarFilasIniciales = async (
    empleadosList: Empleado[],
    params: Parametros
  ) => {
    const empleadosDelPeriodo = empleadosList.filter(
      (emp) =>
        calcularDiasEmpleadoEnPeriodo(
          emp,
          fechas.fechaInicio,
          fechas.fechaFin
        ) > 0
    )

    const saldoMap = await cargarSaldosCliente(empleadosDelPeriodo)
    const anticiposMap = await cargarAnticipos(empleadosDelPeriodo)
    setAnticiposDisponibles(anticiposMap)
    const cuotasAuto = await cargarCuotasAuto(empleadosDelPeriodo)
    const porEmpleado: Record<number, CuotaPrestamoParcial[]> = {}
    cuotasAuto.cuotas.forEach((c) => {
      porEmpleado[c.empleado_id] = [...(porEmpleado[c.empleado_id] || []), c]
    })
    setCuotasPrestamoPorEmpleado(porEmpleado)
    const prestamosMap = cuotasAuto.prestamos
    const ventasCuotasMap = cuotasAuto.ventas

    const rows = empleadosDelPeriodo.map((emp) =>
      crearFilaInicial(
        emp,
        saldoMap,
        anticiposMap,
        prestamosMap,
        ventasCuotasMap,
        params
      )
    )

    setFilas(rows)
  }

  const cargarPlanilla = async () => {
    setLoading(true)
    setMensaje('')
    setPeriodoCargado('')
    setFilas([])
    setDirtyIds([])
    setCuotasPrestamoPorEmpleado({})
    setDocumentosSalida([])
    setAnticiposDisponibles(new Map())

    try {
      const { empleadosList: empleadosCatalogo, parametrosActuales } = await cargarCatalogos()
      const p = await obtenerPeriodoSoloLectura()
      // Un cierre salarial confirmado excluye exclusivamente el período cubierto.
      const { data: cierres, error: errorCierres } = p
        ? await supabase.from('rrhh_cierres_salariales').select('empleado_id').eq('periodo_id', p.id)
        : { data: [] as { empleado_id: number }[], error: null }
      if (errorCierres) throw new Error(`No se pudieron consultar los cierres salariales: ${errorCierres.message}`)
      const empleadosCerrados = new Set((cierres || []).map(c => Number(c.empleado_id)))
      const empleadosList = empleadosCatalogo.filter(e => !empleadosCerrados.has(Number(e.id)))

      if (empleadosList.length === 0 && !p) {
        setFilas([])
        setMensaje(
          'No hay empleados para este período. Revisa sus fechas de ingreso y baja.'
        )
        return
      }

      setDocumentosSalida(await consultarDocumentosSalida(empleadosList.map(e => e.id)))
      const { data, error } = p
        ? await supabase
            .from('rrhh_planilla_empleado')
            .select('*')
            .eq('periodo_id', p.id)
            .order('empleado_id', { ascending: true })
        : { data: [] as PlanillaGuardada[], error: null }

      if (error) throw new Error(`Error cargando planilla: ${error.message}`)
      const guardadas = (data || []) as PlanillaGuardada[]
      // No ocultar silenciosamente una ficha previamente registrada que requiera revisión.
      if (guardadas.some(g => empleadosCerrados.has(Number(g.empleado_id)))) {
        throw new Error('Existe una ficha guardada para un empleado con cierre salarial. Revisa el registro antes de continuar.')
      }

      if (guardadas.length === 0) {
        await generarFilasIniciales(
          empleadosList,
          parametrosActuales
        )
        setPeriodoCargado(`${anio}-${mes}-${quincena}`)
        // La tabla muestra la planilla cargada; no es necesario otro aviso.
        setMensaje('')
        return
      }

      const empleadosDelPeriodo = empleadosList.filter(
        (emp) =>
          calcularDiasEmpleadoEnPeriodo(
            emp,
            fechas.fechaInicio,
            fechas.fechaFin
          ) > 0
      )

      const saldoMap = await cargarSaldosCliente(empleadosDelPeriodo)
      const anticiposMap = await cargarAnticipos(empleadosDelPeriodo)
      setAnticiposDisponibles(anticiposMap)
      const cuotasAuto = await cargarCuotasAuto(empleadosDelPeriodo)
      const { data: propuestasData, error: propuestasError } = await supabase.rpc(
        'rrhh_listar_propuestas_periodo',
        { p_anio: Number(anio), p_mes: Number(mes), p_quincena: Number(quincena) }
      )
      if (propuestasError) {
        throw new Error(`Error cargando propuestas de préstamos: ${propuestasError.message}`)
      }
      const propuestasGuardadas = new Map<string, number>()
      ;((propuestasData || []) as PropuestaGuardada[]).forEach((p) => {
        propuestasGuardadas.set(`${Number(p.empleado_id)}:${Number(p.cuota_id)}`, toNum(p.monto_propuesto))
      })
      const porEmpleado: Record<number, CuotaPrestamoParcial[]> = {}
      cuotasAuto.cuotas.forEach((cuota) => {
        const key = `${cuota.empleado_id}:${cuota.cuota_id}`
        const abonar = propuestasGuardadas.has(key)
          ? propuestasGuardadas.get(key)!
          : cuota.saldo_disponible
        const actual = { ...cuota, abonar }
        porEmpleado[cuota.empleado_id] = [...(porEmpleado[cuota.empleado_id] || []), actual]
      })
      setCuotasPrestamoPorEmpleado(porEmpleado)
      const prestamoPropuestoPorEmpleado = new Map<number, number>()
      Object.entries(porEmpleado).forEach(([id, cuotas]) => {
        prestamoPropuestoPorEmpleado.set(Number(id), round2(cuotas.reduce((s, c) => s + c.abonar, 0)))
      })
      const empMap = new Map(empleadosDelPeriodo.map((e) => [e.id, e]))
      const fichasParaActualizar: number[] = []
      const guardadasEmpleadoIds = new Set(
        guardadas.map((g) => Number(g.empleado_id))
      )

      const rowsGuardadas = guardadas
        .map((g) => {
          const emp = empMap.get(g.empleado_id)
          if (!emp) return null

          const saldo = emp.cliente_id
            ? saldoMap.get(emp.cliente_id)
            : undefined

          // Los valores PAGADOS son una fotografía histórica, nunca recalculamos esos registros.
          // En borradores pendientes, detectar arrastre de cuotas vencidas y exigir guardar
          // antes de confirmar el salario. Los demás componentes del borrador se conservan.
          const autoPrestamos = prestamoPropuestoPorEmpleado.get(g.empleado_id) || 0
          const autoVentas = cuotasAuto.ventas.get(g.empleado_id) || 0
          // Conserva los descuentos parciales elegidos; reduce solo un importe que ya no está disponible.
          const disponible = anticiposMap.get(g.empleado_id) || 0
          const anticipoPropuesto = g.estado === 'PENDIENTE'
            ? Math.min(Math.max(0, toNum(g.anticipos)), disponible)
            : toNum(g.anticipos)
          const requiereActualizacion = g.estado === 'PENDIENTE' && (
            Math.abs(toNum(g.anticipos) - anticipoPropuesto) >= 0.01 ||
            Math.abs(toNum(g.prestamos) - autoPrestamos) >= 0.01 ||
            Math.abs(toNum(g.descuentos_ventas) - autoVentas) >= 0.01
          )
          if (requiereActualizacion) fichasParaActualizar.push(g.empleado_id)
          const totalDesc = requiereActualizacion
            ? round2(toNum(g.total_descuentos) - toNum(g.anticipos) - toNum(g.prestamos) - toNum(g.descuentos_ventas) + anticipoPropuesto + autoPrestamos + autoVentas)
            : toNum(g.total_descuentos)
          return {
            id: g.id,
            revision: g.updated_at,
            empleado_id: g.empleado_id,
            codigo: emp.codigo,
            nombre: emp.nombre_completo,
            cliente_id: emp.cliente_id,
            saldo_cliente: round2(toNum(saldo?.saldo_total)),
            saldo_ventas: round2(toNum(saldo?.saldo_ventas)),
            saldo_granja: round2(toNum(saldo?.saldo_granja)),
            salario_base: String(toNum(g.salario_base)),
            salario_diario: toNum(g.salario_diario),
            hora_normal: toNum(g.hora_normal),
            dias_trabajados: String(toNum(g.dias_trabajados)),
            horas_extra: String(toNum(g.horas_extra)),
            valor_hora_extra: toNum(g.valor_hora_extra),
            salario_ordinario: toNum(g.salario_ordinario),
            monto_horas_extra: toNum(g.monto_horas_extra),
            bono_produccion_diario: String(
              toNum(g.bono_produccion_diario)
            ),
            bono_produccion_total: toNum(g.bono_produccion_total),
            bonificacion_ley: String(toNum(g.bonificacion_ley)),
            otros_bonos: String(toNum(g.otros_bonos)),
            igss: String(toNum(g.igss)),
            irtra: String(toNum(g.irtra)),
            anticipos: String(anticipoPropuesto),
            prestamos: String(requiereActualizacion ? autoPrestamos : toNum(g.prestamos)),
            descuentos_ventas: String(requiereActualizacion ? autoVentas : toNum(g.descuentos_ventas)),
            descuentos_manual: String(toNum(g.descuentos_manual)),
            total_devengado: toNum(g.total_devengado),
            total_descuentos: totalDesc,
            liquido_pagar: requiereActualizacion ? round2(toNum(g.total_devengado) - totalDesc) : toNum(g.liquido_pagar),
            estado: g.estado,
            fecha_pago: g.fecha_pago || '',
            observaciones: g.observaciones || '',
          }
        })
        .filter((row): row is NonNullable<typeof row> => row !== null)

      const empleadosFaltantes = empleadosDelPeriodo.filter(
        (emp) => !guardadasEmpleadoIds.has(emp.id)
      )
      let filasNuevas: PlanillaRow[] = []

      if (empleadosFaltantes.length > 0) {
        const prestamosMap = cuotasAuto.prestamos
        const ventasCuotasMap = cuotasAuto.ventas

        filasNuevas = empleadosFaltantes.map((emp) =>
          crearFilaInicial(
            emp,
            saldoMap,
            anticiposMap,
            prestamosMap,
            ventasCuotasMap,
            parametrosActuales
          )
        )
      }

      const rows = [...rowsGuardadas, ...filasNuevas].sort(
        (a, b) => a.codigo.localeCompare(b.codigo)
      )

      setFilas(rows)
      setDirtyIds(fichasParaActualizar)
      setPeriodoCargado(`${anio}-${mes}-${quincena}`)
      // Mostrar únicamente los avisos que requieren una acción del usuario.
      setMensaje(
        fichasParaActualizar.length > 0
          ? `${fichasParaActualizar.length} ficha(s) tienen descuentos actualizados. Revisa los importes y guarda los cambios.`
          : ''
      )
    } catch (err) {
      console.error(err)
      setMensaje(
        err instanceof Error
          ? err.message
          : 'Error cargando planilla.'
      )
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    cargarPlanilla().catch((err) => {
      console.error(err)
      setMensaje(
        err instanceof Error
          ? err.message
          : 'Error cargando planilla.'
      )
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const actualizarAbonoPrestamo = (empleadoId: number, cuotaId: number, input: string) => {
    if (!mismoPeriodo || saving || pagandoEmpleadoId !== null) return
    const actual = cuotasPrestamoPorEmpleado[empleadoId] || []
    const cuota = actual.find((c) => c.cuota_id === cuotaId)
    if (!cuota) return
    const numero = Number(input)
    if (!Number.isFinite(numero) || numero < 0) return
    const abonar = round2(Math.min(numero, cuota.saldo_disponible))
    const siguientes = actual.map((c) => c.cuota_id === cuotaId ? { ...c, abonar } : c)
    setCuotasPrestamoPorEmpleado((prev) => ({ ...prev, [empleadoId]: siguientes }))
    const suma = round2(siguientes.reduce((acc, c) => acc + c.abonar, 0))
    setFilas((prev) => prev.map((f) => f.empleado_id === empleadoId && f.estado === 'PENDIENTE'
      ? calcularFila({ ...f, prestamos: String(suma) }, parametros)
      : f))
    setDirtyIds((prev) => prev.includes(empleadoId) ? prev : [...prev, empleadoId])
  }

  const updateRow = (
    empleadoId: number,
    field: keyof PlanillaRow,
    value: string
  ) => {
    if (!mismoPeriodo || saving || pagandoEmpleadoId !== null) return

    setFilas((prev) =>
      prev.map((row) => {
        if (
          row.empleado_id !== empleadoId ||
          row.estado !== 'PENDIENTE'
        ) {
          return row
        }

        if (field === 'fecha_pago') {
          return { ...row, fecha_pago: value }
        }

        if (field === 'observaciones') {
          return { ...row, observaciones: value }
        }

        return calcularFila(
          { ...row, [field]: value },
          parametros
        )
      })
    )

    if (field !== 'fecha_pago') {
      setDirtyIds((prev) =>
        prev.includes(empleadoId)
          ? prev
          : [...prev, empleadoId]
      )
    }
  }

  const borradorPayload = (row: PlanillaRow) => ({
    ...(dirtyIds.includes(row.empleado_id) || !row.id
      ? calcularFila(row, parametros)
      : row),
    anio: Number(anio),
    mes: Number(mes),
    quincena: Number(quincena),
    id: undefined,
    estado: undefined,
    fecha_pago: undefined,
    revision: row.revision,
    cuotas_prestamo: (cuotasPrestamoPorEmpleado[row.empleado_id] || []).map((c) => ({
      cuota_id: c.cuota_id,
      monto: c.abonar,
    })),
  })

  const guardarPlanilla = async () => {
    if (!mismoPeriodo) {
      alert('Carga el período seleccionado antes de guardar.')
      return
    }

    if (!filas.length) return

    if (
      filas.some(
        (r) =>
          r.estado !== 'PENDIENTE' &&
          dirtyIds.includes(r.empleado_id)
      )
    ) {
      alert(
        'No se pueden editar fichas PAGADAS o ANULADAS. Recarga la planilla.'
      )
      return
    }

    setSaving(true)
    setMensaje('')

    try {
      const pendientes = filas.filter(
        (r) => r.estado === 'PENDIENTE'
      )

      if (pendientes.length === 0) {
        setMensaje('No hay fichas pendientes por guardar.')
        return
      }

      if (
        !dirtyIds.length &&
        pendientes.every((r) => r.id !== null)
      ) {
        setMensaje('No hay cambios por guardar.')
        return
      }

      if (
        pendientes.some(
          (r) =>
            !Number.isFinite(r.liquido_pagar) ||
            r.liquido_pagar < 0
        )
      ) {
        throw new Error(
          'Hay fichas con importe líquido negativo o inválido.'
        )
      }

      if (pendientes.some(r => !Number.isFinite(Number(r.anticipos)) || Number(r.anticipos) < 0 || round2(Number(r.anticipos)) !== Number(r.anticipos) || Number(r.anticipos) > (anticiposDisponibles.get(r.empleado_id) || 0))) {
        throw new Error('Revisa los anticipos: el descuento no puede superar el saldo disponible ni ser negativo.')
      }

      const { error } = await supabase.rpc(
        'rrhh_guardar_borrador_planilla',
        {
          p_filas: pendientes.map(borradorPayload),
        }
      )

      if (error) {
        throw new Error(
          `No se guardó la planilla: ${error.message}`
        )
      }

      await cargarPlanilla()
      setMensaje('Borradores guardados correctamente.')
    } catch (err) {
      setMensaje(
        err instanceof Error
          ? err.message
          : 'Error guardando borradores.'
      )
    } finally {
      setSaving(false)
    }
  }

  const confirmarPago = async (row: PlanillaRow) => {
    if (
      !mismoPeriodo ||
      !row.id ||
      !row.revision ||
      row.estado !== 'PENDIENTE'
    ) {
      return
    }

    if (dirtyIds.includes(row.empleado_id)) {
      alert(
        'Tienes cambios sin guardar en esta ficha. Primero guarda la planilla.'
      )
      return
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.fecha_pago)) {
      alert(
        'Selecciona la fecha REAL de entrega del salario antes de confirmar.'
      )
      return
    }

    if (pagandoEmpleadoId !== null || saving || loading) return
    setPagandoEmpleadoId(row.empleado_id)
    setMensaje('')

    try {
      // Volver a consultar justo antes del pago, aunque la pantalla ya estuviera abierta.
      const docs = await consultarDocumentosSalida([row.empleado_id])
      setDocumentosSalida(prev => [...prev.filter(d => Number(d.empleado_id) !== row.empleado_id), ...docs])
      const aviso = docs.length > 0
        ? `ATENCIÓN: hay documentos emitidos con salida en esta quincena:\n${docs.map(d => `#${d.id} — ${d.tipo_finiquito}, salida ${d.fecha_salida}, ${money(d.monto_total)}`).join('\n')}\n` +
          'Un documento emitido no demuestra que se haya pagado. Comprueba que el salario de esta ficha no esté cubierto por esos documentos. Si ya fue pagado por otra vía o no puedes comprobarlo, cancela. Si hay un saldo parcial, corrige y guarda primero la ficha.\n\n'
        : ''
      if (!window.confirm(aviso +
        `¿Confirmas que el salario de ${row.codigo} - ${row.nombre} YA FUE ENTREGADO el ${row.fecha_pago}?\n` +
        `Líquido: ${money(row.liquido_pagar)}. Esta acción aplicará anticipos y cuotas y no se puede deshacer desde esta pantalla.`
      )) return

      const { error } = await supabase.rpc(
        'rrhh_confirmar_pago_ficha_con_arrastre',
        {
          p_ficha_id: row.id,
          p_fecha_pago: row.fecha_pago,
          p_revision: row.revision,
        }
      )

      if (error) {
        throw new Error(
          `NO se confirmó el pago: ${error.message}`
        )
      }

      await cargarPlanilla()
      setMensaje(`Pago confirmado para ${row.codigo}.`)
    } catch (err) {
      setMensaje(
        err instanceof Error
          ? err.message
          : 'Error confirmando pago.'
      )
    } finally {
      setPagandoEmpleadoId(null)
    }
  }

  const imprimirFicha = async (row: PlanillaRow) => {
    if (row.estado === 'ANULADO') {
      alert('La ficha está anulada y no corresponde a un pago.')
      return
    }
    if (savingFichaEmpleadoId !== null || saving) return

    setSavingFichaEmpleadoId(row.empleado_id)

    try {
      if (
        !mismoPeriodo ||
        !row.id ||
        dirtyIds.includes(row.empleado_id)
      ) {
        alert(
          'Primero GUARDA el borrador y vuelve a descargar. El PDF no guarda cambios ni pagos.'
        )
        return
      }

      const rowGuardada = row
      const fichaId = row.id

      const doc = new jsPDF('p', 'mm', 'letter') as AutoTableDoc

      await addHeader(
        doc,
        rowGuardada.estado === 'PAGADO'
          ? 'FICHA DE PAGO QUINCENAL'
          : 'FICHA DE PLANILLA - SIN PAGAR'
      )

      doc.setFontSize(10)
      doc.setFont('helvetica', 'bold')
      doc.text(
        `${rowGuardada.codigo} - ${rowGuardada.nombre}`,
        14,
        38
      )
      doc.setFont('helvetica', 'normal')
      doc.text(
        `Ficha planilla ID: ${fichaId || 'N/A'}`,
        14,
        45
      )
      doc.text(`Período: ${fechas.etiqueta}`, 14, 52)
      doc.text(`Estado: ${rowGuardada.estado}`, 105, 52)
      doc.text(
        `Fecha de pago: ${rowGuardada.fecha_pago || 'Pendiente'}`,
        150,
        52
      )

      doc.text(
        rowGuardada.estado === 'PAGADO'
          ? 'Pago registrado en la ficha'
          : 'BORRADOR: NO ACREDITA ENTREGA DE SALARIO NI DESCUENTOS',
        14,
        58
      )

      autoTable(doc, {
        startY: 66,
        head: [['Concepto', 'Cantidad / base', 'Monto']],
        body: [
          [
            'Salario base mensual',
            '',
            money(rowGuardada.salario_base),
          ],
          [
            'Salario diario',
            'Salario / 30',
            money(rowGuardada.salario_diario),
          ],
          [
            'Días trabajados',
            rowGuardada.dias_trabajados,
            money(rowGuardada.salario_ordinario),
          ],
          [
            'Horas extra',
            `${rowGuardada.horas_extra} h x ${money(rowGuardada.valor_hora_extra)}`,
            money(rowGuardada.monto_horas_extra),
          ],
          [
            'Bono producción',
            `${money(rowGuardada.bono_produccion_diario)} x ${rowGuardada.dias_trabajados} días`,
            money(rowGuardada.bono_produccion_total),
          ],
          [
            'Bonificación de ley',
            '',
            money(rowGuardada.bonificacion_ley),
          ],
          [
            'Otros bonos',
            '',
            money(rowGuardada.otros_bonos),
          ],
        ],
        styles: {
          fontSize: 8,
          cellPadding: 2,
        },
        headStyles: {
          fillColor: [30, 41, 59],
        },
      })

      const afterDev =
        (doc.lastAutoTable?.finalY || 54) + 6

      autoTable(doc, {
        startY: afterDev,
        head: [['Descuento', 'Monto']],
        body: [
          ['IGSS', money(rowGuardada.igss)],
          ['IRTRA', money(rowGuardada.irtra)],
          ['Anticipos', money(rowGuardada.anticipos)],
          ['Préstamos', money(rowGuardada.prestamos)],
          [
            'Ventas descontadas',
            money(rowGuardada.descuentos_ventas),
          ],
          [
            'Otros descuentos',
            money(rowGuardada.descuentos_manual),
          ],
        ].filter((r) => toNum(r[1].replace('Q', '')) !== 0),
        styles: {
          fontSize: 8,
          cellPadding: 2,
        },
        headStyles: {
          fillColor: [80, 80, 80],
        },
      })

      const afterDisc =
        (doc.lastAutoTable?.finalY || afterDev) + 8

      autoTable(doc, {
        startY: afterDisc,
        body: [
          [
            'Total devengado',
            money(rowGuardada.total_devengado),
          ],
          [
            'Total descuentos',
            money(rowGuardada.total_descuentos),
          ],
          [
            'Líquido a recibir',
            money(rowGuardada.liquido_pagar),
          ],
        ],
        styles: {
          fontSize: 10,
          cellPadding: 2,
        },
        columnStyles: {
          0: { fontStyle: 'bold' },
          1: {
            halign: 'right',
            fontStyle: 'bold',
          },
        },
        theme: 'grid',
      })

      const yFirma = Math.max(
        (doc.lastAutoTable?.finalY || afterDisc) + 24,
        205
      )

      doc.setFontSize(9)
      doc.text('Recibí conforme:', 14, yFirma)
      doc.line(14, yFirma + 18, 85, yFirma + 18)
      doc.text('Firma del empleado', 31, yFirma + 24)
      doc.line(120, yFirma + 18, 190, yFirma + 18)
      doc.text('Firma / autorización', 139, yFirma + 24)

      if (rowGuardada.observaciones) {
        doc.setFontSize(8)
        doc.text(
          `Observaciones: ${rowGuardada.observaciones}`,
          14,
          yFirma + 36,
          { maxWidth: 180 }
        )
      }

      doc.save(
        fichaPlanillaFileName(
          rowGuardada,
          fichaId,
          anio,
          mes,
          quincena
        )
      )
    } catch (err) {
      console.error(err)
      alert(
        err instanceof Error
          ? err.message
          : 'No se pudo descargar la ficha.'
      )
    } finally {
      setSavingFichaEmpleadoId(null)
    }
  }

  const imprimirReporteGeneral = async () => {
    if (loading || saving || reporting || pagandoEmpleadoId !== null) return
    if (
      !mismoPeriodo || !periodo ||
      filas.length === 0 ||
      dirtyIds.length ||
      filas.some((r) => !r.id)
    ) {
      alert(
        'Primero guarda todos los borradores de este período. Descargar PDF no guarda datos ni aplica descuentos.'
      )
      return
    }

    setReporting(true)
    try {
      // Consultar los importes de cada ficha y sus costos guardados en una sola lectura.
      // No usar la distribución actual del empleado, ni excluir áreas hoy inactivas.
      const { data, error } = await supabase
        .from('rrhh_planilla_empleado')
        .select('id,empleado_id,updated_at,estado,dias_trabajados,horas_extra,total_devengado,total_descuentos,liquido_pagar,rrhh_planilla_area_costo(area_id,porcentaje,monto,rrhh_areas(nombre))')
        .eq('periodo_id', periodo.id)
        .neq('estado', 'ANULADO')
        .order('id', { ascending: true })
      if (error) throw new Error(`No se pudo consultar la distribución guardada: ${error.message}`)
      const guardadas = (data || []) as unknown as FichaReporteGuardada[]
      const vigentes = filas.filter((row) => row.estado !== 'ANULADO')
      const porId = new Map(guardadas.map((f) => [Number(f.id), f]))
      if (guardadas.length !== vigentes.length || vigentes.some((row) => {
        const f = porId.get(Number(row.id))
        return !f || f.updated_at !== row.revision || f.estado !== row.estado ||
          Number(f.empleado_id) !== row.empleado_id ||
          centavos(f.total_devengado) !== centavos(row.total_devengado) ||
          centavos(f.total_descuentos) !== centavos(row.total_descuentos) ||
          centavos(f.liquido_pagar) !== centavos(row.liquido_pagar)
      })) {
        throw new Error('Las fichas guardadas no coinciden con la pantalla. Recarga la planilla; si persiste, revisa las fichas del período antes de emitir el reporte.')
      }
      if (guardadas.length === 0) throw new Error('No hay fichas vigentes guardadas para este reporte.')
      const totales = guardadas.reduce((acc, f) => ({
        devengado: acc.devengado + centavos(f.total_devengado),
        descuentos: acc.descuentos + centavos(f.total_descuentos),
        liquido: acc.liquido + centavos(f.liquido_pagar),
      }), { devengado: 0, descuentos: 0, liquido: 0 })
      const distribucion = resumirCostosGuardados(guardadas)
      const doc = new jsPDF('l', 'mm', 'letter') as AutoTableDoc
      await addHeader(doc, 'REPORTE GENERAL DE PLANILLA (GUARDADO)')

      doc.setFontSize(9)
      doc.text(`Período: ${fechas.etiqueta}`, 14, 34)
      doc.text(`Empleados: ${guardadas.length}`, 14, 40)
      doc.text(`Devengado: ${money(totales.devengado / 100)}`, 75, 40)
      doc.text(`Descuentos: ${money(totales.descuentos / 100)}`, 135, 40)
      doc.text(`Líquido: ${money(totales.liquido / 100)}`, 200, 40)

      autoTable(doc, {
        startY: 48,
        head: [['ID', 'Empleado', 'Días', 'H.E.', 'Devengado', 'Descuentos', 'Líquido', 'Estado']],
        body: vigentes.map((row) => {
          const f = porId.get(Number(row.id))!
          return [row.codigo, row.nombre, String(f.dias_trabajados), String(f.horas_extra),
            money(f.total_devengado), money(f.total_descuentos), money(f.liquido_pagar), f.estado]
        }),
        styles: { fontSize: 7, cellPadding: 1.6 },
        headStyles: { fillColor: [30, 41, 59] },
      })

      const bodyCostos = distribucion.areas.map((a) => [a.nombre, money(a.monto / 100)])
      bodyCostos.push(['Total distribuido guardado', money(distribucion.distribuido / 100)])
      if (distribucion.fichasSinAsignar > 0) {
        bodyCostos.push([`Sin asignar (${distribucion.fichasSinAsignar} fichas)`, money(distribucion.sinAsignar / 100)])
      }
      if (distribucion.fichasConDiferencia > 0) {
        bodyCostos.push([`Diferencia en distribución guardada (${distribucion.fichasConDiferencia} fichas)`, money(distribucion.diferencia / 100)])
      }
      bodyCostos.push(['Total líquido de las fichas', money(totales.liquido / 100)])

      autoTable(doc, {
        startY: (doc.lastAutoTable?.finalY || 48) + 8,
        head: [['Área / distribución guardada', 'Monto']],
        body: bodyCostos,
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [80, 80, 80] },
        columnStyles: { 1: { halign: 'right' } },
        rowPageBreak: 'avoid',
      })

      doc.save(`reporte_planilla_${anio}_${String(mes).padStart(2, '0')}_Q${quincena}.pdf`)
    } catch (err) {
      setMensaje(err instanceof Error ? err.message : 'No se pudo descargar el reporte general.')
    } finally {
      setReporting(false)
    }
  }

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="flex items-center gap-3 mb-4">
        <img
          src="/Logo%20Tech%209_Fondo%20Transparente.png"
          alt="Logo"
          className="h-12"
        />

        <div>
          <h1 className="text-2xl font-bold">
            Recursos Humanos — Planilla
          </h1>
          <p className="text-sm text-slate-600">
            Generación de planilla quincenal, cálculo de pago
            y ficha PDF por empleado.
          </p>
        </div>

        <Link
          href="/rrhh"
          className="ml-auto bg-slate-700 hover:bg-slate-800 text-white px-4 py-2 rounded text-sm"
        >
          Volver a RRHH
        </Link>
      </div>

      <section className="border rounded-lg p-4 bg-white mb-4">
        <h2 className="font-semibold mb-3">
          Período de planilla
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-7 gap-3 items-end">
          <label className="text-sm">
            Año
            <input
              type="number"
              className="mt-1 border rounded px-3 py-2 w-full"
              value={anio}
              onChange={(e) => {
                setAnio(e.target.value)
                setFilas([])
                setPeriodo(null)
                setPeriodoCargado('')
              }}
            />
          </label>

          <label className="text-sm">
            Mes
            <select
              className="mt-1 border rounded px-3 py-2 w-full"
              value={mes}
              onChange={(e) => {
                setMes(e.target.value)
                setFilas([])
                setPeriodo(null)
                setPeriodoCargado('')
              }}
            >
              {Array.from(
                { length: 12 },
                (_, i) => i + 1
              ).map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>

          <label className="text-sm">
            Quincena
            <select
              className="mt-1 border rounded px-3 py-2 w-full"
              value={quincena}
              onChange={(e) => {
                setQuincena(
                  e.target.value as '1' | '2'
                )
                setFilas([])
                setPeriodo(null)
                setPeriodoCargado('')
              }}
            >
              <option value="1">1 al 15</option>
              <option value="2">16 al 30</option>
            </select>
          </label>

          <div className="text-sm border rounded px-3 py-2 bg-slate-50 md:col-span-2">
            <div className="text-slate-600">
              Rango
            </div>
            <div className="font-semibold">
              {fechas.fechaInicio} a {fechas.fechaFin}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Estado: {periodo ? periodo.estado : 'Sin registrar'}
            </div>
          </div>

          <button
            type="button"
            onClick={cargarPlanilla}
            disabled={loading}
            className="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-4 py-2 rounded"
          >
            {loading
              ? 'Cargando...'
              : 'Cargar / generar'}
          </button>

          <button
            type="button"
            onClick={guardarPlanilla}
            disabled={
              saving ||
              !mismoPeriodo ||
              filas.length === 0 ||
              pagandoEmpleadoId !== null
            }
            className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white px-4 py-2 rounded"
          >
            {saving
              ? 'Guardando...'
              : 'Guardar borrador (sin pagar)'}
          </button>
        </div>

        {mensaje && (
          <div className="mt-3 border rounded p-3 text-sm bg-slate-50">
            {mensaje}
          </div>
        )}
      </section>

      <section className="grid grid-cols-1 md:grid-cols-5 gap-3 mb-4">
        <div className="border rounded p-3 bg-white">
          <div className="text-xs text-slate-600">
            Empleados
          </div>
          <div className="font-bold text-lg">
            {resumen.empleados}
          </div>
        </div>

        <div className="border rounded p-3 bg-white">
          <div className="text-xs text-slate-600">
            Pendientes
          </div>
          <div className="font-bold text-lg">
            {resumen.pendientes}
          </div>
        </div>

        <div className="border rounded p-3 bg-white">
          <div className="text-xs text-slate-600">
            Total devengado
          </div>
          <div className="font-bold text-lg">
            {money(resumen.devengado)}
          </div>
        </div>

        <div className="border rounded p-3 bg-white">
          <div className="text-xs text-slate-600">
            Total descuentos
          </div>
          <div className="font-bold text-lg text-red-700">
            {money(resumen.descuentos)}
          </div>
        </div>

        <div className="border rounded p-3 bg-white">
          <div className="text-xs text-slate-600">
            Líquido a pagar
          </div>
          <div className="font-bold text-lg text-emerald-700">
            {money(resumen.liquido)}
          </div>
        </div>
      </section>

      {mismoPeriodo && filasConDocumento.length > 0 && (
        <div className="mb-3 border border-amber-500 rounded p-3 bg-amber-50 text-sm text-amber-900">
          <strong>Revisar pago antes de confirmar: </strong>
          {filasConDocumento.map(row => row.codigo).join(', ')}.
          Hay documentos de salida emitidos en esta quincena. Sus fichas siguen incluidas en el líquido calculado hasta verificar qué salario está pendiente. No pagar dos veces.
        </div>
      )}

      <section className="border rounded-lg p-3 bg-white mb-3">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <label className="text-sm md:col-span-2">
            Buscar empleado
            <input
              type="text"
              className="mt-1 border rounded px-3 py-2 w-full"
              placeholder="Código, nombre o ID"
              value={busquedaEmpleado}
              onChange={(e) =>
                setBusquedaEmpleado(e.target.value)
              }
            />
          </label>

          <label className="text-sm">
            Estado
            <select
              className="mt-1 border rounded px-3 py-2 w-full"
              value={estadoFiltro}
              onChange={(e) =>
                setEstadoFiltro(
                  e.target.value as typeof estadoFiltro
                )
              }
            >
              <option value="TODOS">Todos</option>
              <option value="PENDIENTE">
                Pendientes
              </option>
              <option value="PAGADO">
                Pagados
              </option>
              <option value="ANULADO">
                Anulados
              </option>
            </select>
          </label>

          <div className="text-sm border rounded px-3 py-2 bg-slate-50">
            <div className="text-slate-600">
              Mostrando
            </div>
            <div className="font-semibold">
              {filasVisibles.length} de {filas.length}
            </div>
          </div>
        </div>
      </section>

      <div className="flex flex-wrap justify-end gap-2 mb-3">
        <button
          type="button"
          onClick={imprimirReporteGeneral}
          disabled={filas.length === 0 || loading || saving || reporting || pagandoEmpleadoId !== null}
          className="bg-slate-800 hover:bg-slate-900 disabled:opacity-60 text-white px-4 py-2 rounded text-sm"
        >
          {reporting ? 'Generando PDF...' : 'PDF general'}
        </button>

        <Link
          href="/rrhh/planilla/fichas"
          className="bg-indigo-700 hover:bg-indigo-800 text-white px-4 py-2 rounded text-sm"
        >
          Buscar fichas pasadas
        </Link>
      </div>

      <section className="border rounded-lg bg-white overflow-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-200 sticky top-0">
            <tr>
              <th className="border p-2 text-left">
                Empleado
              </th>
              <th className="border p-2">Salario</th>
              <th className="border p-2">Días</th>
              <th className="border p-2">H. extra</th>
              <th className="border p-2">
                Bono prod.
              </th>
              <th className="border p-2">Bonif.</th>
              <th className="border p-2">IGSS</th>
              <th className="border p-2">IRTRA</th>
              <th className="border p-2">Antic.</th>
              <th className="border p-2">Prést.</th>
              <th className="border p-2">Ventas</th>
              <th className="border p-2">
                Otro desc.
              </th>
              <th className="border p-2">Líquido</th>
              <th className="border p-2">Estado</th>
              <th className="border p-2">Acciones</th>
            </tr>
          </thead>

          <tbody>
            {filasVisibles.map((row) => (
              <tr
                key={row.empleado_id}
                className="align-top"
              >
                <td className="border p-2 min-w-[220px]">
                  <div className="font-semibold">
                    {row.codigo}
                  </div>
                  <div>{row.nombre}</div>

                  {row.estado === 'PENDIENTE' && documentosPorEmpleado.has(row.empleado_id) && (
                    <div className="mt-1 text-[11px] text-amber-800">
                      <div className="font-semibold">Revisar pago por finiquito / recibo</div>
                      {documentosPorEmpleado.get(row.empleado_id)?.map(d => (
                        <div key={d.id}>Doc. #{d.id}: {money(d.monto_total)} · salida {d.fecha_salida}</div>
                      ))}
                      <div>Emisión no confirma pago.</div>
                      <Link href="/rrhh/finiquitos" className="text-blue-700 underline">Consultar documentos</Link>
                    </div>
                  )}

                  {!row.cliente_id && (
                    <div className="mt-1 text-[11px] text-amber-800">
                      Sin cliente relacionado: revisar ventas a crédito.
                    </div>
                  )}

                  {row.saldo_cliente > 0 && (
                    <div className="mt-1 text-[11px] text-red-700">
                      Saldo cliente: {money(row.saldo_cliente)}
                    </div>
                  )}
                </td>

                <td className="border p-2">
                  <input
                    type="number"
                    className="border rounded px-1 py-1 w-24"
                    value={row.salario_base}
                    disabled={
                      row.estado !== 'PENDIENTE' ||
                      saving ||
                      pagandoEmpleadoId !== null
                    }
                    onChange={(e) =>
                      updateRow(
                        row.empleado_id,
                        'salario_base',
                        e.target.value
                      )
                    }
                  />
                  <div className="text-[10px] text-slate-500">
                    Día {money(row.salario_diario)}
                  </div>
                </td>

                <td className="border p-2">
                  <input
                    type="number"
                    className="border rounded px-1 py-1 w-16"
                    value={row.dias_trabajados}
                    disabled={
                      row.estado !== 'PENDIENTE' ||
                      saving ||
                      pagandoEmpleadoId !== null
                    }
                    onChange={(e) =>
                      updateRow(
                        row.empleado_id,
                        'dias_trabajados',
                        e.target.value
                      )
                    }
                  />
                  <div className="text-[10px] text-slate-500">
                    {money(row.salario_ordinario)}
                  </div>
                </td>

                <td className="border p-2">
                  <input
                    type="number"
                    className="border rounded px-1 py-1 w-16"
                    value={row.horas_extra}
                    disabled={
                      row.estado !== 'PENDIENTE' ||
                      saving ||
                      pagandoEmpleadoId !== null
                    }
                    onChange={(e) =>
                      updateRow(
                        row.empleado_id,
                        'horas_extra',
                        e.target.value
                      )
                    }
                  />
                  <div className="text-[10px] text-slate-500">
                    {money(row.monto_horas_extra)}
                  </div>
                </td>

                <td className="border p-2">
                  <input
                    type="number"
                    className="border rounded px-1 py-1 w-20"
                    value={row.bono_produccion_diario}
                    disabled={
                      row.estado !== 'PENDIENTE' ||
                      saving ||
                      pagandoEmpleadoId !== null
                    }
                    onChange={(e) =>
                      updateRow(
                        row.empleado_id,
                        'bono_produccion_diario',
                        e.target.value
                      )
                    }
                  />
                  <div className="text-[10px] text-slate-500">
                    {money(row.bono_produccion_total)}
                  </div>
                </td>

                <td className="border p-2">
                  <input
                    type="number"
                    className="border rounded px-1 py-1 w-20"
                    value={row.bonificacion_ley}
                    disabled={
                      row.estado !== 'PENDIENTE' ||
                      saving ||
                      pagandoEmpleadoId !== null
                    }
                    onChange={(e) =>
                      updateRow(
                        row.empleado_id,
                        'bonificacion_ley',
                        e.target.value
                      )
                    }
                  />
                </td>

                <td className="border p-2">
                  <input
                    type="number"
                    className="border rounded px-1 py-1 w-20"
                    value={row.igss}
                    disabled={
                      row.estado !== 'PENDIENTE' ||
                      saving ||
                      pagandoEmpleadoId !== null
                    }
                    onChange={(e) =>
                      updateRow(
                        row.empleado_id,
                        'igss',
                        e.target.value
                      )
                    }
                  />
                </td>

                <td className="border p-2">
                  <input
                    type="number"
                    className="border rounded px-1 py-1 w-20"
                    value={row.irtra}
                    disabled={
                      row.estado !== 'PENDIENTE' ||
                      saving ||
                      pagandoEmpleadoId !== null
                    }
                    onChange={(e) =>
                      updateRow(
                        row.empleado_id,
                        'irtra',
                        e.target.value
                      )
                    }
                  />
                </td>

                <td className="border p-2">
                  <input
                    type="number"
                    className="border rounded px-1 py-1 w-20"
                    value={row.anticipos}
                    min={0}
                    step="0.01"
                    max={anticiposDisponibles.get(row.empleado_id) || 0}
                    disabled={
                      row.estado !== 'PENDIENTE' ||
                      saving ||
                      pagandoEmpleadoId !== null
                    }
                    onChange={(e) =>
                      updateRow(
                        row.empleado_id,
                        'anticipos',
                        e.target.value
                      )
                    }
                  />
                  {row.estado === 'PENDIENTE' && (
                    <div className="text-[10px] text-slate-500 mt-1">
                      Disponible: {money(anticiposDisponibles.get(row.empleado_id) || 0)}
                      {toNum(row.anticipos) > (anticiposDisponibles.get(row.empleado_id) || 0) && (
                        <div className="text-red-600">Supera el saldo</div>
                      )}
                    </div>
                  )}
                </td>

                <td className="border p-2">
                  <input
                    type="number"
                    className="border rounded px-1 py-1 w-20"
                    value={row.prestamos}
                    disabled
                    title="Este importe se programa en RRHH / Préstamos y se actualiza al recargar la planilla."
                    onChange={(e) =>
                      updateRow(
                        row.empleado_id,
                        'prestamos',
                        e.target.value
                      )
                    }
                  />
                  {(cuotasPrestamoPorEmpleado[row.empleado_id] || []).length > 0 && (
                    <details className="mt-1 text-[10px] min-w-[145px]">
                      <summary className="cursor-pointer text-blue-700 font-semibold">
                        Abonos por cuota ({cuotasPrestamoPorEmpleado[row.empleado_id].length})
                      </summary>
                      <div className="mt-1 space-y-2 border rounded p-1 bg-slate-50">
                        {cuotasPrestamoPorEmpleado[row.empleado_id].map((cuota) => (
                          <label key={cuota.cuota_id} className="block">
                            <span className="block text-slate-600">
                              Cuota #{cuota.cuota_id} · Saldo {money(cuota.saldo_disponible)}
                            </span>
                            <span className="block text-slate-500">Abonar esta quincena:</span>
                            <input
                              type="number" min="0" step="0.01"
                              max={cuota.saldo_disponible}
                              className="border rounded px-1 py-1 w-full bg-white"
                              value={cuota.abonar}
                              disabled={row.estado !== 'PENDIENTE' || saving || pagandoEmpleadoId !== null}
                              onChange={(e) => actualizarAbonoPrestamo(row.empleado_id, cuota.cuota_id, e.target.value)}
                            />
                          </label>
                        ))}
                        <div className="text-slate-600">Solo se cobrará al confirmar el pago real.</div>
                      </div>
                    </details>
                  )}
                </td>

                <td className="border p-2">
                  <input
                    type="number"
                    className="border rounded px-1 py-1 w-20"
                    value={row.descuentos_ventas}
                    disabled
                    title="Este importe se programa en RRHH / Ventas a empleados."
                    onChange={(e) =>
                      updateRow(
                        row.empleado_id,
                        'descuentos_ventas',
                        e.target.value
                      )
                    }
                  />
                  {row.saldo_cliente > 0 && (
                    <>
                      <div className="text-[10px] text-slate-600 mt-1">
                        Deuda: {money(row.saldo_cliente)}
                      </div>
                      {row.estado === 'PENDIENTE' && !saving && pagandoEmpleadoId === null && (
                        <Link
                          href={`/rrhh/descuentos-ventas?empleado=${row.empleado_id}`}
                          className="block mt-1 text-[10px] bg-red-600 text-white rounded px-2 py-1 text-center"
                        >
                          Programar
                        </Link>
                      )}
                    </>
                  )}
                </td>

                <td className="border p-2">
                  <input
                    type="number"
                    className="border rounded px-1 py-1 w-20"
                    value={row.descuentos_manual}
                    disabled={
                      row.estado !== 'PENDIENTE' ||
                      saving ||
                      pagandoEmpleadoId !== null
                    }
                    onChange={(e) =>
                      updateRow(
                        row.empleado_id,
                        'descuentos_manual',
                        e.target.value
                      )
                    }
                  />
                </td>

                <td className="border p-2 font-bold text-right min-w-[90px]">
                  <div>
                    {money(row.liquido_pagar)}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Dev. {money(row.total_devengado)}
                  </div>
                  <div className="text-[10px] text-red-700">
                    Desc. {money(row.total_descuentos)}
                  </div>
                </td>

                <td className="border p-2">
                  <span className="font-semibold">
                    {row.estado}
                  </span>

                  {row.estado === 'PENDIENTE' ? (
                    <label className="block mt-1 text-[10px]">
                      Fecha real de pago
                      <input
                        type="date"
                        className="border rounded px-1 py-1 w-full"
                        value={row.fecha_pago}
                        onChange={(e) =>
                          updateRow(
                            row.empleado_id,
                            'fecha_pago',
                            e.target.value
                          )
                        }
                      />
                    </label>
                  ) : (
                    <div className="text-[10px]">
                      {row.fecha_pago || '—'}
                    </div>
                  )}
                </td>

                <td className="border p-2 min-w-[120px]">
                  <button
                    type="button"
                    onClick={() => imprimirFicha(row)}
                    disabled={
                      saving ||
                      !mismoPeriodo ||
                      !row.id ||
                      dirtyIds.includes(row.empleado_id) ||
                      savingFichaEmpleadoId === row.empleado_id ||
                      row.estado === 'ANULADO'
                    }
                    className="bg-slate-700 hover:bg-slate-800 disabled:opacity-60 text-white rounded px-2 py-1 text-xs mb-1 w-full"
                    title="La descarga NO guarda cambios ni aplica descuentos. Guarda el borrador primero."
                  >
                    {savingFichaEmpleadoId === row.empleado_id
                      ? 'Generando...'
                      : 'PDF guardado'}
                  </button>

                  <div className="text-[10px] text-slate-500 mb-1">
                    {row.id
                      ? `Ficha ID ${row.id}`
                      : 'Guarda el borrador antes del PDF'}
                  </div>

                  {row.estado === 'PENDIENTE' && (
                    <button
                      type="button"
                      onClick={() => confirmarPago(row)}
                      disabled={
                        saving ||
                        pagandoEmpleadoId !== null ||
                        dirtyIds.includes(row.empleado_id) ||
                        !row.id
                      }
                      className="mb-2 bg-red-700 text-white rounded px-2 py-1 text-xs w-full disabled:opacity-50"
                    >
                      {pagandoEmpleadoId === row.empleado_id
                        ? 'Confirmando...'
                        : 'Confirmar pago REAL'}
                    </button>
                  )}

                  {dirtyIds.includes(row.empleado_id) && (
                    <div className="text-amber-700 text-[10px]">
                      Cambios sin guardar
                    </div>
                  )}

                  <textarea
                    className="border rounded px-1 py-1 w-full text-[11px]"
                    placeholder="Observaciones"
                    value={row.observaciones}
                    disabled={
                      row.estado !== 'PENDIENTE' ||
                      saving ||
                      pagandoEmpleadoId !== null
                    }
                    onChange={(e) =>
                      updateRow(
                        row.empleado_id,
                        'observaciones',
                        e.target.value
                      )
                    }
                  />
                </td>
              </tr>
            ))}

            {filas.length === 0 && (
              <tr>
                <td
                  className="p-4 text-slate-600"
                  colSpan={15}
                >
                  Carga o genera una planilla para ver empleados.
                </td>
              </tr>
            )}

            {filas.length > 0 &&
              filasVisibles.length === 0 && (
                <tr>
                  <td
                    className="p-4 text-slate-600"
                    colSpan={15}
                  >
                    No hay empleados que coincidan con
                    el filtro aplicado.
                  </td>
                </tr>
              )}
          </tbody>
        </table>
      </section>
    </div>
  )
}
