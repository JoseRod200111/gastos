'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { jsPDF } from 'jspdf'
import { supabase } from '@/lib/supabaseClient'

type Empleado = {
  id: number
  codigo: string
  nombre_completo: string
  dpi: string | null
  nit: string | null
  telefono: string | null
  direccion: string | null
  fecha_ingreso: string
  fecha_baja: string | null
  motivo_baja: string | null
  estado: 'ACTIVO' | 'BAJA'
  salario_base: number
  empresa_id: number | null
  division_id: number | null
  updated_at: string
}

type Finiquito = {
  id: number
  empleado_id: number
  fecha_documento: string
  lugar: string
  tipo_finiquito: string
  empresa_nombre: string
  nombre_empleado: string
  dpi: string | null
  descripcion_personal: string
  fecha_ingreso: string
  fecha_salida: string
  motivo_baja: string
  forma_pago: string
  monto_total: number
  monto_letras: string
  observaciones: string | null
  estado: 'BORRADOR' | 'EMITIDO' | 'ANULADO'
  created_at: string
  updated_at: string
}

type CierreSalarial = {
  empleado_id: number
  periodo_id: number
  finiquito_id: number
  fecha_pago: string | null
}

type PeriodoCierre = { id: number; fecha_inicio: string; fecha_fin: string; estado: string }

type FormState = {
  id: number | null
  empleado_id: string
  fecha_documento: string
  lugar: string
  tipo_finiquito: string
  empresa_nombre: string
  nombre_empleado: string
  dpi: string
  descripcion_personal: string
  fecha_ingreso: string
  fecha_salida: string
  motivo_baja: string
  forma_pago: string
  monto_total: string
  monto_letras: string
  observaciones: string
  estado: 'BORRADOR' | 'EMITIDO' | 'ANULADO'
}

const todayISO = () => {
  const partes = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Guatemala', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const parte = (tipo: string) => partes.find(p => p.type === tipo)?.value || ''
  return `${parte('year')}-${parte('month')}-${parte('day')}`
}

const emptyForm = (): FormState => ({
  id: null,
  empleado_id: '',
  fecha_documento: todayISO(),
  lugar: 'GUATEMALA',
  tipo_finiquito: 'RENUNCIA VOLUNTARIA',
  empresa_nombre: 'AGROINDUSTRIAS RYB SA',
  nombre_empleado: '',
  dpi: '',
  descripcion_personal: 'guatemalteco(a), mayor de edad',
  fecha_ingreso: '',
  fecha_salida: todayISO(),
  motivo_baja: 'RENUNCIA VOLUNTARIA',
  forma_pago: 'dinero en efectivo',
  monto_total: '',
  monto_letras: '',
  observaciones: '',
  estado: 'BORRADOR',
})

const toNum = (value: string | number | null | undefined) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

const money = (value: string | number | null | undefined) => {
  return `Q. ${toNum(value).toLocaleString('es-GT', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

const meses = [
  'ENERO',
  'FEBRERO',
  'MARZO',
  'ABRIL',
  'MAYO',
  'JUNIO',
  'JULIO',
  'AGOSTO',
  'SEPTIEMBRE',
  'OCTUBRE',
  'NOVIEMBRE',
  'DICIEMBRE',
]

const unidades = [
  '',
  'UNO',
  'DOS',
  'TRES',
  'CUATRO',
  'CINCO',
  'SEIS',
  'SIETE',
  'OCHO',
  'NUEVE',
  'DIEZ',
  'ONCE',
  'DOCE',
  'TRECE',
  'CATORCE',
  'QUINCE',
  'DIECISÉIS',
  'DIECISIETE',
  'DIECIOCHO',
  'DIECINUEVE',
]

const decenas = [
  '',
  '',
  'VEINTE',
  'TREINTA',
  'CUARENTA',
  'CINCUENTA',
  'SESENTA',
  'SETENTA',
  'OCHENTA',
  'NOVENTA',
]

const centenas = [
  '',
  'CIENTO',
  'DOSCIENTOS',
  'TRESCIENTOS',
  'CUATROCIENTOS',
  'QUINIENTOS',
  'SEISCIENTOS',
  'SETECIENTOS',
  'OCHOCIENTOS',
  'NOVECIENTOS',
]

const numeroEnteroALetras = (numero: number): string => {
  const n = Math.floor(Math.abs(numero))
  if (n === 0) return 'CERO'
  if (n < 20) return unidades[n]
  if (n < 30) {
    if (n === 20) return 'VEINTE'
    return `VEINTI${unidades[n - 20].toLowerCase()}`.toUpperCase()
  }
  if (n < 100) {
    const d = Math.floor(n / 10)
    const u = n % 10
    return u === 0 ? decenas[d] : `${decenas[d]} Y ${unidades[u]}`
  }
  if (n === 100) return 'CIEN'
  if (n < 1000) {
    const c = Math.floor(n / 100)
    const r = n % 100
    return r === 0 ? centenas[c] : `${centenas[c]} ${numeroEnteroALetras(r)}`
  }
  if (n < 1000000) {
    const miles = Math.floor(n / 1000)
    const r = n % 1000
    const prefijo = miles === 1 ? 'MIL' : `${numeroEnteroALetras(miles)} MIL`
    return r === 0 ? prefijo : `${prefijo} ${numeroEnteroALetras(r)}`
  }
  const millones = Math.floor(n / 1000000)
  const r = n % 1000000
  const prefijo = millones === 1 ? 'UN MILLÓN' : `${numeroEnteroALetras(millones)} MILLONES`
  return r === 0 ? prefijo : `${prefijo} ${numeroEnteroALetras(r)}`
}

const quetzalesALetras = (value: string | number | null | undefined) => {
  const monto = toNum(value)
  const entero = Math.floor(Math.abs(monto))
  const centavos = Math.round((Math.abs(monto) - entero) * 100)
  const base = `${numeroEnteroALetras(entero)} QUETZALES`
  if (centavos === 0) return `${base} EXACTOS`
  return `${base} CON ${String(centavos).padStart(2, '0')}/100`
}

const fechaNormal = (fecha: string) => {
  if (!fecha) return ''
  const [year, month, day] = fecha.split('-')
  return `${day}/${month}/${year}`
}

const fechaLarga = (fecha: string) => {
  if (!fecha) return ''
  const [year, month, day] = fecha.split('-').map(Number)
  return `${day} DE ${meses[month - 1]} DE ${year}`
}

const fechaLegal = (lugar: string, fecha: string) => {
  if (!fecha) return lugar.toUpperCase()
  const [year, month, day] = fecha.split('-').map(Number)
  return `${lugar.toUpperCase()}, ${numeroEnteroALetras(day)} (${day}) DE ${meses[month - 1]} DEL AÑO ${numeroEnteroALetras(year)} (${year})`
}

const esReciboSalario = (tipo: string) => ['RECIBO DE SALARIO POR DESPIDO', 'RECIBO DE SALARIO POR RENUNCIA', 'RECIBO DE SALARIO'].includes(tipo.trim().toUpperCase())

// Plantilla local: no ventanas emergentes, servicios externos ni observaciones internas.
type TramoPDF = { texto: string; negrita: boolean }
type BloquePDF = { tramos: TramoPDF[]; tam: number; centrado?: boolean; sangria?: number; espacio: number }
const normal = (texto: string): TramoPDF => ({ texto, negrita: false })
const fuerte = (texto: string): TramoPDF => ({ texto, negrita: true })

const bloquesFiniquito = (form: FormState): BloquePDF[] => {
  const parcial = esReciboSalario(form.tipo_finiquito)
  const tipo = form.tipo_finiquito.trim().toUpperCase()
  const motivo = form.motivo_baja.trim().toUpperCase()
  const dpi = form.dpi.trim() || 'SIN DPI REGISTRADO'
  const bloques: BloquePDF[] = []
  const p = (...tramos: TramoPDF[]) => bloques.push({ tramos, tam: 10.3, espacio: 7 })
  const centro = (texto: string, tam: number, espacio: number) => bloques.push({ tramos: [fuerte(texto)], tam, centrado: true, espacio })
  const viñeta = (texto: string) => bloques.push({ tramos: [normal('•  ' + texto)], tam: 10.3, sangria: 13, espacio: 2.5 })
  centro(parcial ? `RECIBO DE SALARIO POR ${motivo}` : `FINIQUITO LABORAL POR ${tipo}`, 14, 11)
  centro(fechaLegal(form.lugar, form.fecha_documento), 11, 11)
  centro(parcial ? 'CONSTANCIA DE PAGO A CUENTA DE SALARIO' : `FINIQUITO LABORAL, ${tipo} Y RECIBO DE PAGO TOTAL`, 11.5, 12)
  p(normal('Yo, '), fuerte(form.nombre_empleado), normal(`, ${form.descripcion_personal}, me identifico con Documento Personal de Identificación -DPI- número `), fuerte(dpi), normal(', por medio del presente documento '), fuerte('HAGO CONSTAR:'))
  p(fuerte('PRIMERO: '), normal('Que ingresé a laborar para la entidad mercantil '), fuerte(form.empresa_nombre), normal(', el día '), fuerte(fechaLarga(form.fecha_ingreso)), normal(', finalizando la relación laboral el día '), fuerte(fechaLarga(form.fecha_salida)), normal(', por '), fuerte(parcial ? motivo : form.motivo_baja), normal(parcial ? '.' : ', libre y espontánea, sin que haya mediado despido, presión, amenaza, engaño o coacción alguna por parte del patrono.'))
  p(fuerte('SEGUNDO: '), normal(parcial ? `Que al recibir efectivamente el pago en ${form.forma_pago}, firmo como constancia de haber recibido la cantidad de:` : `Que he recibido a mi entera y completa satisfacción, en ${form.forma_pago}, la cantidad total de:`))
  centro(money(form.monto_total), 16, 4)
  centro(`(${form.monto_letras.trim() || quetzalesALetras(form.monto_total)})`.toUpperCase(), 11, 10)
  if (parcial) {
    p(fuerte('TERCERO: '), normal('El importe indicado corresponde exclusivamente a un '), fuerte('PAGO A CUENTA DE SALARIO POR DÍAS TRABAJADOS'), normal('.'))
    p(fuerte('CUARTO: '), normal('La presente constancia acredita únicamente el monto efectivamente entregado. No certifica el pago de otros conceptos laborales.'))
    p(fuerte('QUINTO: '), normal('Este recibo no constituye finiquito total ni renuncia de derechos por prestaciones, diferencias salariales u otros conceptos que correspondan.'))
    p(fuerte('SEXTO: '), normal('Firmo el presente documento como constancia de recepción del importe indicado, en el lugar y fecha consignados.'))
    p(normal('Fecha efectiva de recepción: __________________________'))
  } else {
    // Texto íntegro de la plantilla original de finiquito por renuncia.
    p(fuerte('TERCERO: '), normal('Declaro expresamente que el monto recibido corresponde al '), fuerte('PAGO TOTAL, DEFINITIVO Y SIN RESERVA ALGUNA'), normal(' de todos los derechos derivados de la relación laboral, incluyendo pero no limitándose a:'))
    for (const concepto of [
      'Salarios ordinarios y extraordinarios devengados',
      'Vacaciones vencidas y/o proporcionales',
      'Aguinaldo proporcional',
      'Bono 14 proporcional',
      'Bonificaciones, comisiones, horas extras, si existieran',
      'Cualquier otra prestación laboral, legal o contractual',
      'Cualquier ajuste pendiente ante IGSS, SAT o Ministerio de Trabajo',
    ]) viñeta(concepto)
    p(fuerte('CUARTO: '), normal('Manifiesto que '), fuerte('NO EXISTE'), normal(' saldo pendiente alguno a mi favor, por lo que declaro totalmente solvente a '), fuerte(form.empresa_nombre), normal('.'))
    p(fuerte('QUINTO: '), normal('En virtud de lo anterior, '), fuerte('RENUNCIO DE FORMA EXPRESA, VOLUNTARIA, DEFINITIVA E IRREVOCABLE'), normal(' a iniciar, promover o continuar cualquier tipo de acción, reclamo o demanda, de carácter administrativo, judicial o extrajudicial, en contra de '), fuerte(form.empresa_nombre), normal(', sus representantes legales, accionistas, administradores o empleados, ante el Ministerio de Trabajo, IGSS, juzgados laborales o cualquier otra autoridad, por hechos presentes o futuros, conocidos o desconocidos, derivados directa o indirectamente de la relación laboral.'))
    p(fuerte('SEXTO: '), normal('Declaro bajo juramento que firmo el presente documento en pleno uso de mis facultades mentales, libre de error, dolo, violencia o intimidación, comprendiendo plenamente su contenido y alcance legal.'))
    p(normal('Para los efectos legales correspondientes, firmo el presente '), fuerte(`FINIQUITO LABORAL POR ${form.tipo_finiquito} Y RECIBO DE PAGO TOTAL`), normal(', en el lugar y fecha indicados.'))
  }
  return bloques
}

const buildFiniquitoPdf = (form: FormState) => {
  const doc = new jsPDF({ unit: 'pt', format: 'letter', compress: true })
  const ancho = doc.internal.pageSize.getWidth()
  const alto = doc.internal.pageSize.getHeight()
  const margen = 56, superior = 64, inferior = 52, reservaFirma = 116
  const bloques = bloquesFiniquito(form)
  type Palabra = { partes: TramoPDF[]; ancho: number }
  type Linea = { palabras: Palabra[]; ancho: number }
  const fuente = (tam: number, negrita: boolean) => {
    doc.setFont('helvetica', negrita ? 'bold' : 'normal')
    doc.setFontSize(tam)
  }
  const medir = (texto: string, tam: number, negrita: boolean) => {
    fuente(tam, negrita)
    return doc.getTextWidth(texto)
  }
  const envolver = (bloque: BloquePDF, tam: number, max: number): Linea[] => {
    const palabras: Palabra[] = []
    let palabra: Palabra = { partes: [], ancho: 0 }
    const cerrar = () => {
      if (palabra.partes.length) palabras.push(palabra)
      palabra = { partes: [], ancho: 0 }
    }
    for (const tramo of bloque.tramos) {
      for (const token of tramo.texto.match(/\s+|\S+/g) || []) {
        if (/^\s+$/.test(token)) cerrar()
        else {
          // No se recorta texto; los identificadores excepcionalmente largos se parten.
          if (medir(token, tam, tramo.negrita) > max) {
            cerrar()
            let trozo = ''
            for (const c of token) {
              if (trozo && medir(trozo + c, tam, tramo.negrita) > max) {
                palabras.push({ partes: [{ texto: trozo, negrita: tramo.negrita }], ancho: medir(trozo, tam, tramo.negrita) })
                trozo = ''
              }
              trozo += c
            }
            palabra = { partes: [{ texto: trozo, negrita: tramo.negrita }], ancho: medir(trozo, tam, tramo.negrita) }
          } else {
            palabra.partes.push({ texto: token, negrita: tramo.negrita })
            palabra.ancho += medir(token, tam, tramo.negrita)
          }
        }
      }
    }
    cerrar()
    const lineas: Linea[] = []
    let linea: Linea = { palabras: [], ancho: 0 }
    const espacio = medir(' ', tam, false)
    for (const w of palabras) {
      const adicional = w.ancho + (linea.palabras.length ? espacio : 0)
      if (linea.palabras.length && linea.ancho + adicional > max) {
        lineas.push(linea)
        linea = { palabras: [], ancho: 0 }
      }
      linea.ancho += w.ancho + (linea.palabras.length ? espacio : 0)
      linea.palabras.push(w)
    }
    if (linea.palabras.length) lineas.push(linea)
    return lineas
  }
  const preparar = (escala: number) => bloques.map(b => {
    const tam = b.tam * escala
    const max = ancho - margen * 2 - (b.sangria || 0)
    const lineas = envolver(b, tam, max)
    return { b, tam, max, lineas, paso: tam * 1.31, despues: b.espacio * escala }
  })
  let preparados = preparar(1)
  // Mantener una sola hoja en los casos normales, sin sacrificar legibilidad.
  for (const escala of [0.98, 0.96, 0.94, 0.92]) {
    const requerido = preparados.reduce((s, b) => s + b.lineas.length * b.paso + b.despues, 0)
    if (superior + requerido + reservaFirma <= alto - inferior) break
    preparados = preparar(escala)
  }
  let y = superior
  doc.setTextColor(0, 0, 0)
  for (const bloque of preparados) {
    const { b, tam, max, lineas, paso, despues } = bloque
    for (let i = 0; i < lineas.length; i++) {
      if (y + paso > alto - inferior) { doc.addPage(); y = superior }
      const linea = lineas[i]
      const natural = medir(' ', tam, false)
      const justifica = !b.centrado && !b.sangria && i < lineas.length - 1 && linea.palabras.length > 1
      const espacio = justifica ? natural + (max - linea.ancho) / (linea.palabras.length - 1) : natural
      let x = b.centrado ? (ancho - linea.ancho) / 2 : margen + (b.sangria || 0)
      for (const w of linea.palabras) {
        for (const tramo of w.partes) {
          fuente(tam, tramo.negrita)
          doc.text(tramo.texto, x, y)
          x += medir(tramo.texto, tam, tramo.negrita)
        }
        x += espacio
      }
      y += paso
    }
    y += despues
  }
  if (y + reservaFirma > alto - inferior) { doc.addPage(); y = superior }
  y += 36
  doc.setDrawColor(0, 0, 0)
  doc.setLineWidth(0.65)
  doc.line(ancho / 2 - 125, y, ancho / 2 + 125, y)
  y += 15
  fuente(10.5, true)
  const nombres = doc.splitTextToSize(form.nombre_empleado, ancho - 2 * margen) as string[]
  for (const nombre of nombres) { doc.text(nombre, ancho / 2, y, { align: 'center' }); y += 13 }
  fuente(10, false)
  doc.text(`DPI No. ${form.dpi.trim() || 'SIN DPI REGISTRADO'}`, ancho / 2, y, { align: 'center' })
  y += 15
  doc.text('Huella dactilar:', ancho / 2, y, { align: 'center' })
  // El espacio inferior queda deliberadamente libre para la huella real.
  return doc
}

const formularioDesdeDocumento = (doc: Finiquito): FormState => ({
  id: doc.id,
  empleado_id: String(doc.empleado_id),
  fecha_documento: doc.fecha_documento,
  lugar: doc.lugar,
  tipo_finiquito: doc.tipo_finiquito,
  empresa_nombre: doc.empresa_nombre,
  nombre_empleado: doc.nombre_empleado,
  dpi: doc.dpi || '',
  descripcion_personal: doc.descripcion_personal,
  fecha_ingreso: doc.fecha_ingreso,
  fecha_salida: doc.fecha_salida,
  motivo_baja: doc.motivo_baja,
  forma_pago: doc.forma_pago,
  monto_total: String(doc.monto_total),
  monto_letras: doc.monto_letras,
  observaciones: doc.observaciones || '',
  estado: doc.estado,
})

export default function RrhhFiniquitosPage() {
  const [empleados, setEmpleados] = useState<Empleado[]>([])
  const [finiquitos, setFiniquitos] = useState<Finiquito[]>([])
  const [form, setForm] = useState<FormState>(emptyForm())
  const [busqueda, setBusqueda] = useState('')
  const [estadoFiltro, setEstadoFiltro] = useState<'TODOS' | 'ACTIVO' | 'BAJA'>('ACTIVO')
  const [loading, setLoading] = useState(true)
  const [datosListos, setDatosListos] = useState(false)
  const [revisionEmpleado, setRevisionEmpleado] = useState<string | null>(null)
  const [documentoOriginal, setDocumentoOriginal] = useState<Finiquito | null>(null)
  const enOperacion = useRef(false)
  const soloLectura = documentoOriginal !== null && documentoOriginal.estado !== 'BORRADOR'
  const [saving, setSaving] = useState(false)
  const [mensaje, setMensaje] = useState('')
  const [cierres, setCierres] = useState<CierreSalarial[]>([])
  const [errorCierres, setErrorCierres] = useState('')

  const cargarDatos = async () => {
    setLoading(true)
    setDatosListos(false)
    try {
      const [empleadosRes, finiquitosRes] = await Promise.all([
        supabase.from('rrhh_empleados')
          .select('id,codigo,nombre_completo,dpi,nit,telefono,direccion,fecha_ingreso,fecha_baja,motivo_baja,estado,salario_base,empresa_id,division_id,updated_at')
          .order('nombre_completo', { ascending: true }),
        supabase.from('rrhh_finiquitos')
          .select('id,empleado_id,fecha_documento,lugar,tipo_finiquito,empresa_nombre,nombre_empleado,dpi,descripcion_personal,fecha_ingreso,fecha_salida,motivo_baja,forma_pago,monto_total,monto_letras,observaciones,estado,created_at,updated_at')
          .order('created_at', { ascending: false }),
      ])
      if (empleadosRes.error || finiquitosRes.error) throw new Error(empleadosRes.error?.message || finiquitosRes.error?.message || 'Error de consulta')
      const nuevosEmpleados = (empleadosRes.data || []) as Empleado[]
      const nuevosDocumentos = (finiquitosRes.data || []) as Finiquito[]
      setEmpleados(nuevosEmpleados)
      setFiniquitos(nuevosDocumentos)
      // La consulta de cierres es independiente: un fallo no impide descargar PDFs.
      try {
        const todos: CierreSalarial[] = []
        for (let inicio = 0; ; inicio += 500) {
          const res = await supabase.from('rrhh_cierres_salariales')
            .select('empleado_id,periodo_id,finiquito_id,fecha_pago')
            .order('empleado_id').order('periodo_id').range(inicio, inicio + 499)
          if (res.error) throw new Error(res.error.message)
          const pagina = (res.data || []) as CierreSalarial[]
          todos.push(...pagina)
          if (pagina.length < 500) break
        }
        setCierres(todos)
        setErrorCierres('')
      } catch (err) {
        setErrorCierres(`No se pudieron consultar los cierres salariales. Actualiza antes de confirmar: ${err instanceof Error ? err.message : String(err)}`)
      }
      setDatosListos(true)
      return { empleados: nuevosEmpleados, finiquitos: nuevosDocumentos }
    } catch (err) {
      setMensaje(`No se pudieron actualizar los datos. Recarga antes de operar: ${err instanceof Error ? err.message : String(err)}`)
      return null
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void cargarDatos()
  }, [])

  const nuevoFormulario = () => {
    setForm(emptyForm())
    setRevisionEmpleado(null)
    setDocumentoOriginal(null)
    setMensaje('')
  }

  const recargar = async () => {
    if (enOperacion.current) return
    nuevoFormulario()
    await cargarDatos()
  }

  const empleadosMap = useMemo(() => {
    const map = new Map<number, Empleado>()
    empleados.forEach((empleado) => map.set(empleado.id, empleado))
    return map
  }, [empleados])

  const empleadosFiltrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    return empleados.filter((empleado) => {
      const estadoOk = estadoFiltro === 'TODOS' || empleado.estado === estadoFiltro
      const texto = `${empleado.codigo} ${empleado.nombre_completo} ${empleado.dpi || ''} ${empleado.nit || ''}`.toLowerCase()
      return estadoOk && (q === '' || texto.includes(q))
    })
  }, [busqueda, empleados, estadoFiltro])

  const finiquitosFiltrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    return finiquitos.filter((finiquito) => {
      const empleado = empleadosMap.get(finiquito.empleado_id)
      const estadoEmpleado = empleado?.estado || 'BAJA'
      const estadoOk = estadoFiltro === 'TODOS' || estadoEmpleado === estadoFiltro
      const texto = `${finiquito.nombre_empleado} ${finiquito.dpi || ''} ${empleado?.codigo || ''}`.toLowerCase()
      return estadoOk && (q === '' || texto.includes(q))
    })
  }, [busqueda, empleadosMap, estadoFiltro, finiquitos])

  const seleccionarEmpleado = (empleadoId: string) => {
    const empleado = empleadosMap.get(Number(empleadoId))
    setDocumentoOriginal(null)
    setRevisionEmpleado(empleado?.updated_at || null)
    setMensaje('')
    if (!empleado) {
      setForm({ ...emptyForm(), empleado_id: empleadoId })
      return
    }

    setForm({
      ...emptyForm(),
      empleado_id: String(empleado.id),
      nombre_empleado: empleado.nombre_completo,
      dpi: empleado.dpi || '',
      fecha_ingreso: empleado.fecha_ingreso || '',
      fecha_salida: empleado.fecha_baja || todayISO(),
      motivo_baja: empleado.motivo_baja || 'RENUNCIA VOLUNTARIA',
      tipo_finiquito: /DESPIDO/i.test(empleado.motivo_baja || '') ? 'RECIBO DE SALARIO POR DESPIDO' : (empleado.motivo_baja || 'RENUNCIA VOLUNTARIA'),
      monto_letras: '',
    })
  }

  const editarFiniquito = (finiquito: Finiquito) => {
    setDocumentoOriginal(finiquito)
    setRevisionEmpleado(empleadosMap.get(finiquito.empleado_id)?.updated_at || null)
    setForm(formularioDesdeDocumento(finiquito))
    setMensaje(finiquito.estado === 'BORRADOR' ? '' : 'Documento guardado de solo consulta. Para corregirlo, revisa su historial antes de anularlo.')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const generarLetras = () => {
    setForm((prev) => ({ ...prev, monto_letras: quetzalesALetras(prev.monto_total) }))
  }

  // Descarga local: no guarda documentos ni modifica empleados o pagos.
  const descargarPdf = (data: FormState, esBorrador: boolean) => {
    if (!esReciboSalario(data.tipo_finiquito) && (!['RENUNCIA', 'RENUNCIA VOLUNTARIA'].includes(data.tipo_finiquito.trim().toUpperCase()) || !['RENUNCIA', 'RENUNCIA VOLUNTARIA'].includes(data.motivo_baja.trim().toUpperCase()))) {
      setMensaje('La plantilla de finiquito total corresponde a renuncia. Revisa el tipo y motivo del documento.')
      return
    }
    if (!data.nombre_empleado.trim() || !data.fecha_ingreso || !data.fecha_salida || !data.fecha_documento) {
      setMensaje('Completa el empleado y las fechas del documento antes de descargar.')
      return
    }

    const monto = Number(data.monto_total)
    if (!data.monto_total.trim() || !Number.isFinite(monto) || monto < 0 || monto > 100000000 || Math.abs(monto * 100 - Math.round(monto * 100)) > 0.000001 || (esReciboSalario(data.tipo_finiquito) && monto <= 0) || data.fecha_salida < data.fecha_ingreso || data.fecha_documento < data.fecha_salida) {
      setMensaje('Completa un monto válido y revisa las fechas antes de descargar.')
      return
    }
    if ([data.lugar, data.empresa_nombre, data.descripcion_personal, data.motivo_baja, data.forma_pago].some(value => !value.trim())) {
      setMensaje('Completa los datos del documento antes de descargar.')
      return
    }
    try {
      const doc = buildFiniquitoPdf(data)
      const nombre = data.nombre_empleado.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '_')
      doc.save(`${esBorrador ? 'Borrador_' : ''}${esReciboSalario(data.tipo_finiquito) ? 'Recibo_salario' : 'Finiquito'}_${nombre}_${data.fecha_salida}.pdf`)
      setMensaje(esBorrador
        ? 'PDF descargado para revisión. No se guardó ni emitió el documento, no se modificó el estado laboral y no se registró ningún pago.'
        : 'PDF generado. La descarga no registra ni confirma un pago.')
    } catch (err) {
      setMensaje(`No se pudo generar el PDF: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const imprimirFormulario = async (source: Finiquito) => {
    if (!datosListos || loading || enOperacion.current) return
    if (source.estado === 'ANULADO') {
      setMensaje('No se puede descargar un documento anulado.')
      return
    }
    enOperacion.current = true
    try {
      const res = await supabase.from('rrhh_finiquitos').select('*').eq('id', source.id).single()
      if (res.error || !res.data) throw new Error(res.error?.message || 'Documento no encontrado')
      const actual = res.data as Finiquito
      if (actual.estado !== source.estado || actual.updated_at !== source.updated_at) {
        setDatosListos(false)
        setMensaje('El documento cambió. Actualiza los registros antes de descargar.')
        return
      }
      descargarPdf(formularioDesdeDocumento(actual), actual.estado === 'BORRADOR')
    } catch (err) {
      setMensaje(`No se pudo verificar el documento guardado: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      enOperacion.current = false
    }
  }

  const descargarFormularioActual = () => {
    if (saving || loading || !datosListos || enOperacion.current) return
    if (documentoOriginal?.estado === 'ANULADO') return
    if (documentoOriginal?.estado === 'EMITIDO') {
      void imprimirFormulario(documentoOriginal)
      return
    }
    // Aunque se haya seleccionado Emitido en el formulario, solo el guardado
    // exitoso convierte el borrador en un documento emitido.
    descargarPdf(form, true)
  }

  const guardarFiniquito = async () => {
    if (enOperacion.current || !datosListos || loading || soloLectura) return
    setMensaje('')
    const empleadoId = Number(form.empleado_id)
    if (!empleadoId || !revisionEmpleado) {
      setMensaje('Selecciona un empleado actualizado.')
      return
    }
    if (form.id && (!documentoOriginal || documentoOriginal.id !== form.id || documentoOriginal.empleado_id !== empleadoId)) {
      setMensaje('Vuelve a seleccionar el borrador guardado.')
      return
    }
    const hoy = todayISO()
    if (!form.fecha_ingreso || !form.fecha_salida || !form.fecha_documento || form.fecha_salida < form.fecha_ingreso || form.fecha_documento < form.fecha_salida || form.fecha_documento > hoy) {
      setMensaje('Revisa las fechas de ingreso, salida y documento. No pueden ser futuras.')
      return
    }
    const monto = Number(form.monto_total)
    const recibo = esReciboSalario(form.tipo_finiquito)
    if (!form.monto_total.trim() || !Number.isFinite(monto) || monto < 0 || monto > 100000000 || Math.abs(monto * 100 - Math.round(monto * 100)) > 0.000001 || (recibo && monto <= 0)) {
      setMensaje('Ingresa un monto válido con hasta dos decimales. Un recibo salarial requiere un monto positivo.')
      return
    }
    if (form.estado === 'ANULADO') {
      setMensaje('Utiliza la acción Anular del documento registrado.')
      return
    }
    const tipo = form.tipo_finiquito.trim().toUpperCase()
    const motivo = form.motivo_baja.trim().toUpperCase()
    if (!recibo && (!['RENUNCIA', 'RENUNCIA VOLUNTARIA'].includes(tipo) || !['RENUNCIA', 'RENUNCIA VOLUNTARIA'].includes(motivo))) {
      setMensaje('La plantilla de finiquito total corresponde a renuncia. Revisa el tipo y motivo.')
      return
    }
    const payload = {
      empleado_id: empleadoId,
      fecha_documento: form.fecha_documento,
      lugar: form.lugar.trim(),
      tipo_finiquito: tipo,
      empresa_nombre: form.empresa_nombre.trim(),
      nombre_empleado: form.nombre_empleado.trim(),
      dpi: form.dpi.trim() || null,
      descripcion_personal: form.descripcion_personal.trim(),
      fecha_ingreso: form.fecha_ingreso,
      fecha_salida: form.fecha_salida,
      motivo_baja: motivo,
      forma_pago: form.forma_pago.trim(),
      monto_total: monto,
      monto_letras: form.monto_letras.trim() || quetzalesALetras(monto),
      observaciones: form.observaciones.trim() || null,
      estado: form.estado,
    }
    if (form.estado === 'EMITIDO' && !window.confirm(recibo
      ? '¿Emitir este recibo salarial? No modifica el estado laboral ni confirma un pago.'
      : '¿Emitir el finiquito total por renuncia? Se registrará la baja si corresponde. El documento deberá firmarse únicamente cuando se hayan pagado los conceptos que declara. La emisión no confirma un pago.')) return
    enOperacion.current = true
    setSaving(true)
    try {
      const res = await supabase.rpc('rrhh_guardar_finiquito_operativo', {
        p_id: form.id,
        p_revision: documentoOriginal?.updated_at || null,
        p_empleado_revision: revisionEmpleado,
        p_datos: payload,
        p_motivo_anulacion: null,
      })
      if (res.error) throw new Error(res.error.message)
      const id = Number(res.data?.id)
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Respuesta sin identificador verificable. Actualiza antes de repetir.')
      setEstadoFiltro('TODOS')
      const datos = await cargarDatos()
      const guardado = datos?.finiquitos.find(d => d.id === id)
      if (!guardado || !datos) {
        setDatosListos(false)
        setMensaje('El servidor confirmó el guardado, pero no se pudo recuperar el documento. Actualiza los registros; no repitas el guardado.')
        return
      }
      setDocumentoOriginal(guardado)
      setRevisionEmpleado(datos.empleados.find(e => e.id === guardado.empleado_id)?.updated_at || null)
      setForm(formularioDesdeDocumento(guardado))
      setMensaje(guardado.estado === 'BORRADOR' ? 'Borrador guardado. El estado laboral no cambió.' : recibo ? 'Recibo emitido. No confirma pago ni modifica el estado laboral.' : 'Finiquito emitido y estado laboral verificado. La emisión no confirma un pago.')
    } catch (err) {
      setDatosListos(false)
      setMensaje(`No se pudo confirmar el guardado: ${err instanceof Error ? err.message : String(err)}. Actualiza antes de intentar nuevamente.`)
    } finally {
      setSaving(false)
      enOperacion.current = false
    }
  }

  const cierrePorDocumento = (doc: Finiquito) => cierres.find(c => c.finiquito_id === doc.id)

  const puedeCerrarSalario = (doc: Finiquito) => {
    const empleado = empleadosMap.get(doc.empleado_id)
    return doc.estado === 'EMITIDO' && toNum(doc.monto_total) > 0 &&
      empleado?.estado === 'BAJA' && empleado.fecha_baja === doc.fecha_salida &&
      empleado.fecha_ingreso === doc.fecha_ingreso && Boolean(doc.updated_at)
  }

  const confirmarSalarioPagado = async (doc: Finiquito) => {
    if (!datosListos || loading || enOperacion.current || errorCierres || !puedeCerrarSalario(doc) || cierrePorDocumento(doc)) return
    enOperacion.current = true
    setSaving(true)
    setMensaje('')
    try {
      // No se deduce una quincena a partir del número de día: usar las fechas reales guardadas.
      const periodosRes = await supabase.from('rrhh_periodos_planilla')
        .select('id,fecha_inicio,fecha_fin,estado')
        .lte('fecha_inicio', doc.fecha_salida).gte('fecha_fin', doc.fecha_salida).limit(2)
      if (periodosRes.error) throw new Error(periodosRes.error.message)
      const periodos = (periodosRes.data || []) as PeriodoCierre[]
      if (periodos.length !== 1 || periodos[0].estado !== 'ABIERTO') {
        setMensaje('No hay una única quincena abierta que corresponda a esta fecha de salida. Revisa el período en Planillas.')
        return
      }
      const periodo = periodos[0]
      const existentes = await supabase.from('rrhh_cierres_salariales').select('finiquito_id')
        .eq('empleado_id', doc.empleado_id).eq('periodo_id', periodo.id).limit(1)
      if (existentes.error) throw new Error(existentes.error.message)
      if (existentes.data?.length) {
        await cargarDatos()
        setMensaje('Esta quincena ya tiene un cierre salarial registrado. No se registró otro pago.')
        return
      }
      const fichas = await supabase.from('rrhh_planilla_empleado').select('id')
        .eq('empleado_id', doc.empleado_id).eq('periodo_id', periodo.id).limit(1)
      if (fichas.error) throw new Error(fichas.error.message)
      if (fichas.data?.length) {
        setMensaje('Ya existe una ficha de esta quincena. Revisa la ficha antes de registrar el cierre; no se modificó ningún registro.')
        return
      }
      const fecha = window.prompt('Fecha efectiva en que se pagó el salario (AAAA-MM-DD). Ingresa la fecha real, no la fecha de emisión del documento.', '')
      if (fecha === null) return
      const pago = fecha.trim()
      const parsed = new Date(`${pago}T00:00:00Z`)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(pago) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== pago || pago > todayISO() || pago < doc.fecha_ingreso) {
        setMensaje('Ingresa una fecha de pago válida, no futura y no anterior al ingreso.')
        return
      }
      if (!window.confirm(`¿Confirmas que ${doc.nombre_empleado} recibió el salario COMPLETO de todos los días trabajados en la quincena ${fechaNormal(periodo.fecha_inicio)} a ${fechaNormal(periodo.fecha_fin)}, mediante el documento #${doc.id} por ${money(doc.monto_total)}, con fecha de pago ${fechaNormal(pago)}?\n\nSolo confirma si ya no queda salario pendiente de esa quincena. Se excluirá de Planillas. No se generará otro pago.`)) return
      const res = await supabase.rpc('rrhh_confirmar_cierre_salarial', {
        p_finiquito_id: doc.id,
        p_revision: doc.updated_at,
        p_periodo_id: periodo.id,
        p_fecha_pago: pago,
        p_salario_completo: true,
      })
      if (res.error) throw new Error(res.error.message)
      if (Number(res.data?.finiquito_id) !== doc.id || Number(res.data?.periodo_id) !== periodo.id || Number(res.data?.empleado_id) !== doc.empleado_id) throw new Error('Respuesta sin cierre verificable')
      // Reflejar el éxito confirmado aun si la consulta posterior falla.
      setCierres(prev => [...prev.filter(c => c.empleado_id !== doc.empleado_id || c.periodo_id !== periodo.id), { empleado_id: doc.empleado_id, periodo_id: periodo.id, finiquito_id: doc.id, fecha_pago: pago }])
      const datos = await cargarDatos()
      setMensaje(datos ? 'Salario pagado registrado. El empleado ya no se incluirá en la planilla de esa quincena al recargarla.' : 'El servidor confirmó el cierre salarial. Actualiza los datos antes de realizar otra operación; no repitas el registro.')
    } catch (err) {
      setDatosListos(false)
      setMensaje(`No se pudo confirmar el cierre: ${err instanceof Error ? err.message : String(err)}. Actualiza antes de volver a intentar.`)
    } finally {
      setSaving(false)
      enOperacion.current = false
    }
  }

  const anularDocumento = async (doc: Finiquito) => {
    if (!datosListos || loading || enOperacion.current || doc.estado === 'ANULADO') return
    if (cierrePorDocumento(doc)) {
      setMensaje('Este documento respalda un cierre salarial y no puede anularse sin revisar primero el pago registrado.')
      return
    }
    const empleado = empleadosMap.get(doc.empleado_id)
    if (!empleado?.updated_at || !doc.updated_at) {
      setMensaje('No se pudo verificar la revisión. Actualiza los registros.')
      return
    }
    const motivo = window.prompt(`Motivo para anular el documento #${doc.id}. La anulación no reactiva al empleado ni revierte pagos reales.`)
    if (motivo === null) return
    if (!motivo.trim() || motivo.trim().length > 1000) {
      setMensaje('Indica un motivo de anulación de 1 a 1000 caracteres.')
      return
    }
    if (!window.confirm(`¿Anular el documento #${doc.id}? Se conservará el historial y no se reactivará al empleado.`)) return
    enOperacion.current = true
    setSaving(true)
    try {
      const res = await supabase.rpc('rrhh_guardar_finiquito_operativo', {
        p_id: doc.id,
        p_revision: doc.updated_at,
        p_empleado_revision: empleado.updated_at,
        p_datos: { empleado_id: doc.empleado_id, estado: 'ANULADO' },
        p_motivo_anulacion: motivo.trim(),
      })
      if (res.error) throw new Error(res.error.message)
      if (Number(res.data?.id) !== doc.id || res.data?.estado !== 'ANULADO') throw new Error('No se pudo verificar la anulación.')
      const datos = await cargarDatos()
      if (!datos) return
      if (form.id === doc.id) {
        const guardado = datos.finiquitos.find(d => d.id === doc.id)
        if (guardado) {
          setDocumentoOriginal(guardado)
          setForm(formularioDesdeDocumento(guardado))
          setRevisionEmpleado(datos.empleados.find(e => e.id === guardado.empleado_id)?.updated_at || null)
        } else nuevoFormulario()
      }
      setMensaje(`Documento #${doc.id} anulado. Se conserva el historial; el estado laboral y los pagos no se modificaron.`)
    } catch (err) {
      setDatosListos(false)
      setMensaje(`No se pudo confirmar la anulación: ${err instanceof Error ? err.message : String(err)}. Actualiza antes de intentar nuevamente.`)
    } finally {
      setSaving(false)
      enOperacion.current = false
    }
  }

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="flex items-center justify-between mb-6 gap-4">
        <div className="flex items-center gap-4">
          <img src="/Logo%20Tech%209_Fondo%20Transparente.png" alt="Logo Empresa" className="h-16" />
          <div>
            <h1 className="text-2xl font-bold">Recursos Humanos — Finiquitos</h1>
            <p className="text-sm text-slate-600">
              Genera el finiquito laboral, actualiza el estado del empleado y permite descargarlo directamente como PDF.
            </p>
          </div>
        </div>
        <Link href="/rrhh" className="px-4 py-2 rounded bg-slate-700 text-white hover:bg-slate-800">
          Volver a RRHH
        </Link>
      </div>

      {mensaje && <div className="mb-4 border rounded p-3 text-sm bg-white">{mensaje}</div>}

      <div className="grid gap-5 lg:grid-cols-[1.05fr_1fr]">
        <section className="border rounded-lg p-4 bg-white shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold">Datos del finiquito</h2>
            <button
              type="button"
              onClick={nuevoFormulario}
              disabled={saving || loading || !datosListos}
              className="px-3 py-2 rounded bg-slate-200 hover:bg-slate-300 text-sm"
            >
              Nuevo
            </button>
          </div>

          {soloLectura && <p className="text-sm text-slate-600 mb-3">Documento #{documentoOriginal?.id} de solo consulta.</p>}
          <fieldset disabled={soloLectura || saving || loading || !datosListos} className="grid gap-3 md:grid-cols-2 disabled:opacity-80">
            <label className="text-sm">
              Empleado
              <select
                value={form.empleado_id}
                disabled={form.id !== null}
                onChange={(e) => seleccionarEmpleado(e.target.value)}
                className="w-full border rounded p-2 mt-1"
              >
                <option value="">Selecciona empleado</option>
                {empleados.map((empleado) => (
                  <option key={empleado.id} value={empleado.id}>
                    {empleado.codigo} — {empleado.nombre_completo} ({empleado.estado})
                  </option>
                ))}
              </select>
            </label>

            <label className="text-sm">
              Estado del finiquito
              <select
                value={form.estado}
                onChange={(e) => setForm({ ...form, estado: e.target.value as FormState['estado'] })}
                className="w-full border rounded p-2 mt-1"
              >
                <option value="BORRADOR">Borrador</option>
                <option value="EMITIDO">Emitido</option>
                {form.estado === 'ANULADO' && <option value="ANULADO">Anulado</option>}
              </select>
            </label>

            <label className="text-sm">
              Nombre empleado
              <input
                value={form.nombre_empleado}
                readOnly
                onChange={(e) => setForm({ ...form, nombre_empleado: e.target.value })}
                className="w-full border rounded p-2 mt-1"
              />
            </label>

            <label className="text-sm">
              DPI
              <input
                value={form.dpi}
                onChange={(e) => setForm({ ...form, dpi: e.target.value })}
                className="w-full border rounded p-2 mt-1"
              />
            </label>

            <label className="text-sm">
              Descripción personal
              <input
                value={form.descripcion_personal}
                onChange={(e) => setForm({ ...form, descripcion_personal: e.target.value })}
                className="w-full border rounded p-2 mt-1"
              />
            </label>

            <label className="text-sm">
              Empresa / patrono
              <input
                value={form.empresa_nombre}
                onChange={(e) => setForm({ ...form, empresa_nombre: e.target.value })}
                className="w-full border rounded p-2 mt-1"
              />
            </label>

            <label className="text-sm">
              Fecha documento
              <input
                type="date"
                value={form.fecha_documento}
                onChange={(e) => setForm({ ...form, fecha_documento: e.target.value })}
                className="w-full border rounded p-2 mt-1"
              />
            </label>

            <label className="text-sm">
              Lugar
              <input
                value={form.lugar}
                onChange={(e) => setForm({ ...form, lugar: e.target.value })}
                className="w-full border rounded p-2 mt-1"
              />
            </label>

            <label className="text-sm">
              Fecha ingreso
              <input
                type="date"
                value={form.fecha_ingreso}
                readOnly
                onChange={(e) => setForm({ ...form, fecha_ingreso: e.target.value })}
                className="w-full border rounded p-2 mt-1"
              />
            </label>

            <label className="text-sm">
              Fecha salida
              <input
                type="date"
                value={form.fecha_salida}
                onChange={(e) => setForm({ ...form, fecha_salida: e.target.value })}
                className="w-full border rounded p-2 mt-1"
              />
            </label>

            <label className="text-sm">
              Tipo de finiquito
              <input
                value={form.tipo_finiquito}
                onChange={(e) => setForm({ ...form, tipo_finiquito: e.target.value })}
                className="w-full border rounded p-2 mt-1"
              />
            </label>

            <label className="text-sm">
              Motivo de baja
              <input
                value={form.motivo_baja}
                onChange={(e) => setForm({ ...form, motivo_baja: e.target.value })}
                className="w-full border rounded p-2 mt-1"
              />
            </label>

            <label className="text-sm">
              Forma de pago
              <input
                value={form.forma_pago}
                onChange={(e) => setForm({ ...form, forma_pago: e.target.value })}
                className="w-full border rounded p-2 mt-1"
              />
            </label>

            <label className="text-sm">
              Monto total
              <input
                type="number"
                step="0.01"
                value={form.monto_total}
                onChange={(e) => setForm({ ...form, monto_total: e.target.value, monto_letras: '' })}
                className="w-full border rounded p-2 mt-1"
              />
            </label>

            <label className="text-sm md:col-span-2">
              Monto en letras
              <div className="flex gap-2 mt-1">
                <input
                  value={form.monto_letras}
                  onChange={(e) => setForm({ ...form, monto_letras: e.target.value })}
                  className="w-full border rounded p-2"
                  placeholder="Se puede generar automáticamente"
                />
                <button
                  type="button"
                  onClick={generarLetras}
                  className="px-3 py-2 rounded bg-slate-700 text-white whitespace-nowrap"
                >
                  Generar letras
                </button>
              </div>
            </label>

            <label className="text-sm md:col-span-2">
              Observaciones internas (no aparecen en el PDF)
              <textarea
                value={form.observaciones}
                onChange={(e) => setForm({ ...form, observaciones: e.target.value })}
                className="w-full border rounded p-2 mt-1 min-h-20"
              />
            </label>
          </fieldset>

          <div className="flex flex-wrap gap-3 mt-4">
            <button
              type="button"
              onClick={guardarFiniquito}
              disabled={saving || loading || !datosListos || soloLectura || !revisionEmpleado}
              className="px-4 py-2 rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:bg-slate-400"
            >
              {saving ? 'Guardando...' : form.estado === 'EMITIDO' ? 'Emitir y guardar' : 'Guardar borrador'}
            </button>
            <button
              type="button"
              onClick={descargarFormularioActual}
              disabled={saving || loading || !datosListos || !form.empleado_id || documentoOriginal?.estado === 'ANULADO'}
              className="px-4 py-2 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:bg-slate-400"
            >
              Descargar PDF
            </button>
          </div>

          <p className="text-xs text-slate-600 mt-3">
            Puedes descargar el PDF sin guardar ni dar de baja al empleado. Si aún no se ha emitido, el archivo se identifica como borrador en su nombre. Guardar un borrador no cambia el estado laboral. Emitir un finiquito total por renuncia registra la baja si corresponde; ni emitir ni descargar confirma un pago. Anular no reactiva al empleado. Firma el documento solo cuando los conceptos declarados hayan sido pagados.
          </p>
        </section>

        <section className="border rounded-lg p-4 bg-white shadow-sm">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="font-semibold">Buscar empleados y finiquitos</h2>
            <button type="button" onClick={recargar} disabled={loading || saving} className="px-3 py-2 rounded bg-blue-600 text-white disabled:bg-slate-400 text-sm">Actualizar</button>
          </div>
          <div className="grid gap-3 md:grid-cols-[1fr_180px] mb-4">
            <input
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Código, nombre, DPI o NIT"
              className="border rounded p-2"
            />
            <select
              value={estadoFiltro}
              onChange={(e) => setEstadoFiltro(e.target.value as 'TODOS' | 'ACTIVO' | 'BAJA')}
              className="border rounded p-2"
            >
              <option value="TODOS">Todos</option>
              <option value="ACTIVO">Activos</option>
              <option value="BAJA">Baja</option>
            </select>
          </div>

          <div className="border rounded mb-5 overflow-auto max-h-72">
            <table className="w-full text-sm border-collapse">
              <thead className="bg-slate-200 sticky top-0">
                <tr>
                  <th className="border p-2 text-left">ID</th>
                  <th className="border p-2 text-left">Empleado</th>
                  <th className="border p-2 text-left">Estado</th>
                  <th className="border p-2 text-left">Acción</th>
                </tr>
              </thead>
              <tbody>
                {empleadosFiltrados.map((empleado) => (
                  <tr key={empleado.id}>
                    <td className="border p-2 font-semibold">{empleado.codigo}</td>
                    <td className="border p-2">{empleado.nombre_completo}</td>
                    <td className="border p-2">{empleado.estado}</td>
                    <td className="border p-2">
                      <button
                        type="button"
                        onClick={() => seleccionarEmpleado(String(empleado.id))}
                        disabled={saving || loading || !datosListos}
                        className="px-2 py-1 rounded bg-slate-700 text-white"
                      >
                        Seleccionar
                      </button>
                    </td>
                  </tr>
                ))}
                {empleadosFiltrados.length === 0 && (
                  <tr>
                    <td colSpan={4} className="border p-3 text-slate-600">
                      {loading ? 'Cargando...' : 'No hay empleados con los filtros aplicados.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <h2 className="font-semibold mb-3">Finiquitos registrados</h2>
          {errorCierres && <p className="text-xs text-red-700 mb-2">{errorCierres}</p>}
          <div className="border rounded overflow-auto max-h-[420px]">
            <table className="w-full text-sm border-collapse">
              <thead className="bg-slate-200 sticky top-0">
                <tr>
                  <th className="border p-2 text-left">Fecha</th>
                  <th className="border p-2 text-left">Empleado</th>
                  <th className="border p-2 text-right">Monto</th>
                  <th className="border p-2 text-left">Estado</th>
                  <th className="border p-2 text-left">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {finiquitosFiltrados.map((finiquito) => (
                  <tr key={finiquito.id}>
                    <td className="border p-2">{fechaNormal(finiquito.fecha_salida)}</td>
                    <td className="border p-2">{finiquito.nombre_empleado}</td>
                    <td className="border p-2 text-right">{money(finiquito.monto_total)}</td>
                    <td className="border p-2">
                      {finiquito.estado}
                      {cierrePorDocumento(finiquito) && (
                        <div className="text-xs text-emerald-700 font-semibold mt-1">
                          Salario pagado
                          <div className="font-normal">{cierrePorDocumento(finiquito)?.fecha_pago ? fechaNormal(cierrePorDocumento(finiquito)!.fecha_pago!) : 'Fecha de pago no registrada'}</div>
                        </div>
                      )}
                    </td>
                    <td className="border p-2">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => editarFiniquito(finiquito)}
                          disabled={saving || loading || !datosListos}
                          className="px-2 py-1 rounded bg-slate-700 text-white"
                        >
                          {finiquito.estado === 'BORRADOR' ? 'Editar' : 'Ver'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void imprimirFormulario(finiquito)}
                          disabled={saving || loading || !datosListos || finiquito.estado === 'ANULADO'}
                          className="px-2 py-1 rounded bg-blue-600 text-white disabled:bg-slate-400"
                        >
                          PDF
                        </button>
                        {puedeCerrarSalario(finiquito) && !cierrePorDocumento(finiquito) && (
                          <button type="button" onClick={() => void confirmarSalarioPagado(finiquito)} disabled={saving || loading || !datosListos || Boolean(errorCierres)} className="px-2 py-1 rounded bg-emerald-600 text-white disabled:bg-slate-400">
                            Confirmar salario pagado
                          </button>
                        )}
                        {finiquito.estado !== 'ANULADO' && !cierrePorDocumento(finiquito) && (
                          <button type="button" onClick={() => void anularDocumento(finiquito)} disabled={saving || loading || !datosListos} className="px-2 py-1 rounded bg-red-600 text-white disabled:bg-slate-400">
                            Anular
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {finiquitosFiltrados.length === 0 && (
                  <tr>
                    <td colSpan={5} className="border p-3 text-slate-600">
                      No hay finiquitos registrados con los filtros aplicados.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  )
}
