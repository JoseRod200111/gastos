'use client'

import { useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { supabase } from '@/lib/supabaseClient'
import { leerReciboAbono, descargarReciboAbono } from '@/lib/ventasRecibosAbono'

/* ─────────────────────── Tipos ─────────────────────── */
type Filtros = {
  empresa_id: string
  division_id: string
  desde: string
  hasta: string
  id: string
  cliente_nombre: string
  cliente_nit: string
}

type EmpresaRel = { nombre: string | null }
type DivisionRel = { nombre: string | null }
type ClienteRel = { nombre: string | null; nit: string | null }
type ClienteCatalogo = { id: number; nombre: string; nit: string | null }

type VentaCab = {
  id: number
  fecha: string
  cantidad: number | null // lo usamos como TOTAL (suma de detalles)
  observaciones: string | null
  empresa_id: number | null
  division_id: number | null
  cliente_id: number | null
  cliente_id_original: number | null // referencia al dato que existe en Supabase
  empresas?: EmpresaRel | null
  divisiones?: DivisionRel | null
  clientes?: ClienteRel | null
}

type Producto = {
  id: number
  nombre: string | null
  sku: string | null
  unidad: string | null
  control_inventario: boolean | null
}

type Detalle = {
  id: number
  venta_id: number
  producto_id: number | null
  concepto: string | null
  cantidad: number | null
  precio_unitario: number | null
  importe: number | null
  forma_pago_id: number | null
  documento: string | null
  productos?: Producto | null
}

/* ─────────────────────── Utils ─────────────────────── */
const DETALLE_VENTA_TABLE = 'detalle_venta'

const toNum = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const round2 = (n: number) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100

const calcImporte = (cant: unknown, precio: unknown) => round2(toNum(cant) * toNum(precio))

// El nombre que aparece en el detalle nunca determina qué producto mueve existencias:
// esa relación se hace únicamente mediante producto_id.
const normalizarNombre = (valor: string | null | undefined) =>
  (valor || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('es')

// La conversión de crédito a contado necesita un abono real.
const metodoEsPendiente = (id: number | null, formas: ReadonlyArray<{ id: number; metodo: string }>) => {
  if (id === null) return true
  const nombre = formas.find((f) => Number(f.id) === id)?.metodo
  return !nombre || nombre.toLocaleLowerCase('es').includes('pendiente')
}

const fechaLocalHoy = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const fechaRealValida = (fecha: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false
  const d = new Date(`${fecha}T12:00:00`)
  return !Number.isNaN(d.getTime()) &&
    `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` === fecha
}


const cloneDetalles = (src: Record<number, Detalle[]>) => {
  const out: Record<number, Detalle[]> = {}
  for (const [k, arr] of Object.entries(src)) {
    out[Number(k)] = arr.map((d) => ({
      ...d,
      productos: d.productos ? { ...d.productos } : null,
    }))
  }
  return out
}

const detalleEqual = (a: Detalle, b: Detalle) => {
  return (
    (a.producto_id ?? null) === (b.producto_id ?? null) &&
    (a.concepto ?? '') === (b.concepto ?? '') &&
    toNum(a.cantidad) === toNum(b.cantidad) &&
    toNum(a.precio_unitario) === toNum(b.precio_unitario) &&
    toNum(a.importe) === toNum(b.importe) &&
    (a.forma_pago_id ?? null) === (b.forma_pago_id ?? null) &&
    (a.documento ?? '') === (b.documento ?? '')
  )
}

const esDetalleNuevo = (d: Detalle) => d.id < 0

const detalleVacio = (ventaId: number): Detalle => ({
  id: -Date.now() - Math.floor(Math.random() * 1000),
  venta_id: ventaId,
  producto_id: null,
  concepto: '',
  cantidad: 0,
  precio_unitario: 0,
  importe: 0,
  forma_pago_id: null,
  documento: '',
  productos: null,
})

/* ─────────────────────── Página ─────────────────────── */
export default function VerVentas() {
  const [ventas, setVentas] = useState<VentaCab[]>([])
  const [detalles, setDetalles] = useState<Record<number, Detalle[]>>({})
  const [detallesOriginal, setDetallesOriginal] = useState<Record<number, Detalle[]>>({})
  const [cabecerasOriginal, setCabecerasOriginal] = useState<Record<number, VentaCab>>({})

  const [empresas, setEmpresas] = useState<any[]>([])
  const [divisiones, setDivisiones] = useState<any[]>([])
  const [clientes, setClientes] = useState<ClienteCatalogo[]>([])
  const [errorClientes, setErrorClientes] = useState('')
  const [guardandoCabeceraId, setGuardandoCabeceraId] = useState<number | null>(null)
  const [formasPago, setFormasPago] = useState<any[]>([])
  const [productos, setProductos] = useState<Producto[]>([])
  const [errorProductos, setErrorProductos] = useState('')

  const [filtros, setFiltros] = useState<Filtros>({
    empresa_id: '',
    division_id: '',
    desde: '',
    hasta: '',
    id: '',
    cliente_nombre: '',
    cliente_nit: '',
  })

  const [mostrarIncompletas, setMostrarIncompletas] = useState(false)
  const [ventasConPendientes, setVentasConPendientes] = useState<Record<number, boolean>>({})
  const [guardandoDetalleId, setGuardandoDetalleId] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [mensaje, setMensaje] = useState('')
  // Solo la búsqueda más reciente puede publicar resultados.
  const solicitudActiva = useRef(0)
  const permitirIdDeUrl = useRef(true)
  // Mantener el mismo UUID si se pierde la respuesta de red durante un cobro.
  const cobrosEnCursoRef = useRef<Record<string, { clave: string; solicitud: string; fecha: string }>>({})

  const marcarPendiente = (ventaId: number, val: boolean) => {
    setVentasConPendientes((prev) => ({ ...prev, [ventaId]: val }))
  }

  /* catálogos */
  useEffect(() => {
    ;(async () => {
      const [emp, div, fp] = await Promise.all([
        supabase.from('empresas').select('*'),
        supabase.from('divisiones').select('*'),
        supabase.from('forma_pago').select('*'),
      ])

      setEmpresas(emp.data || [])
      setDivisiones(div.data || [])
      setFormasPago(fp.data || [])

      // Consultar todo el catálogo, no solo el primer lote de PostgREST.
      // Un selector incompleto podría dejar una venta asociada al producto incorrecto.
      try {
        const lista: Producto[] = []
        for (let inicio = 0; ; inicio += 1000) {
          const { data, error } = await supabase
            .from('productos')
            .select('id, nombre, sku, unidad, control_inventario')
            .order('nombre', { ascending: true })
            .order('id', { ascending: true })
            .range(inicio, inicio + 999)
          if (error) throw error
          lista.push(...((data || []) as Producto[]))
          if (!data || data.length < 1000) break
        }
        setProductos(lista)
        setErrorProductos('')
      } catch (error) {
        setProductos([])
        setErrorProductos(
          `No fue posible cargar los productos: ${error instanceof Error ? error.message : 'error desconocido'}. No se permitirán cambios de producto.`
        )
      }

      // Evitar el límite de 1000 registros de PostgREST: un desplegable
      // incompleto podría impedir corregir la venta hacia un cliente existente.
      const lista: ClienteCatalogo[] = []
      try {
        for (let inicio = 0; ; inicio += 1000) {
          const { data, error } = await supabase
            .from('clientes')
            .select('id,nombre,nit')
            .order('nombre', { ascending: true })
            .order('id', { ascending: true })
            .range(inicio, inicio + 999)
          if (error) throw error
          lista.push(...((data || []) as ClienteCatalogo[]))
          if (!data || data.length < 1000) break
        }
        setClientes(lista)
        setErrorClientes('')
      } catch (error) {
        setClientes([])
        setErrorClientes(
          `No se pudo cargar el catálogo de clientes: ${error instanceof Error ? error.message : 'error de consulta'}. No se permitirá cambiar clientes.`
        )
      }
    })()
  }, [])

  /* datos */
  const cargarDatos = async () => {
    const solicitud = ++solicitudActiva.current
    const vigente = () => solicitud === solicitudActiva.current
    setLoading(true)
    setMensaje('')

    const params = new URLSearchParams(window.location.search)
    const idUrl = params.get('id')

    // Strict Mode puede ejecutar la carga inicial dos veces. Mantener el
    // id de URL hasta que el usuario realice una búsqueda explícita.
    const idInicial = permitirIdDeUrl.current ? (idUrl || '') : ''
    const filtrosAplicados = {
      ...filtros,
      id: filtros.id || idInicial,
    }
    if (idInicial && !filtros.id) {
      setFiltros((prev) => ({ ...prev, id: idInicial }))
    }

    const usaFiltroCliente =
      Boolean(filtrosAplicados.cliente_nombre?.trim()) ||
      Boolean(filtrosAplicados.cliente_nit?.trim())

    const hayFiltroFuerte =
      Boolean(filtrosAplicados.id?.trim()) ||
      Boolean(filtrosAplicados.empresa_id) ||
      Boolean(filtrosAplicados.division_id) ||
      Boolean(filtrosAplicados.desde) ||
      Boolean(filtrosAplicados.hasta) ||
      usaFiltroCliente

    const selectCamposBasicos = `
      id, fecha, cantidad, observaciones,
      empresa_id, division_id, cliente_id,
      empresas ( nombre ),
      divisiones ( nombre )
    `.trim()

    const selectClientes = usaFiltroCliente
      ? `, clientes!inner ( nombre, nit )`
      : `, clientes ( nombre, nit )`

    const selectString = `${selectCamposBasicos}${selectClientes}`

    let query = supabase
      .from('ventas')
      .select(selectString)
      .order('fecha', { ascending: false })
      .order('id', { ascending: false })

    if (filtrosAplicados.id) query = query.eq('id', filtrosAplicados.id)
    if (filtrosAplicados.empresa_id) query = query.eq('empresa_id', filtrosAplicados.empresa_id)
    if (filtrosAplicados.division_id) query = query.eq('division_id', filtrosAplicados.division_id)
    if (filtrosAplicados.desde) query = query.gte('fecha', filtrosAplicados.desde)
    if (filtrosAplicados.hasta) query = query.lte('fecha', filtrosAplicados.hasta)

    if (filtrosAplicados.cliente_nombre?.trim()) {
      query = query.ilike('clientes.nombre', `%${filtrosAplicados.cliente_nombre.trim()}%`)
    }

    if (filtrosAplicados.cliente_nit?.trim()) {
      query = query.ilike('clientes.nit', `%${filtrosAplicados.cliente_nit.trim()}%`)
    }

    // Evita congelar la página cargando todo el histórico sin filtros.
    // Sin filtros muestra solo las últimas 100 ventas; con ID, cliente, fechas, empresa o división busca lo solicitado.
    if (!hayFiltroFuerte) {
      query = query.limit(100)
    }

    const { data, error } = await query
    if (!vigente()) return

    if (error) {
      console.error('Error cargando ventas', error)
      setMensaje(`Error cargando ventas: ${error.message}`)
      setVentas([])
      setDetalles({})
      setDetallesOriginal({})
      setCabecerasOriginal({})
      setVentasConPendientes({})
      setLoading(false)
      return
    }

    const cabList: VentaCab[] = ((data ?? []) as any[]).map((r: any) => ({
      id: r.id,
      fecha: r.fecha,
      cantidad: r.cantidad,
      observaciones: r.observaciones,
      empresa_id: r.empresa_id,
      division_id: r.division_id,
      cliente_id: r.cliente_id,
      cliente_id_original: r.cliente_id,
      empresas: r.empresas ?? null,
      divisiones: r.divisiones ?? null,
      clientes: r.clientes ?? null,
    }))

    const ids = cabList.map((v) => v.id)

    if (ids.length === 0) {
      setVentas([])
      setDetalles({})
      setDetallesOriginal({})
      setCabecerasOriginal({})
      setVentasConPendientes({})
      if (hayFiltroFuerte) setMensaje('No se encontraron ventas con los filtros seleccionados.')
      setLoading(false)
      return
    }

    const { data: detAll, error: detErr } = await supabase
      .from(DETALLE_VENTA_TABLE)
      .select(
        `
        id, venta_id, producto_id, concepto, cantidad,
        precio_unitario, importe, forma_pago_id, documento,
        productos ( id, nombre, sku, unidad, control_inventario )
      `
      )
      .in('venta_id', ids)
      .order('id', { ascending: true })

    if (!vigente()) return

    if (detErr) {
      console.error('Error cargando detalles', detErr)
      setMensaje(`La venta sí cargó, pero hubo problema cargando detalles: ${detErr.message}`)
      setDetalles({})
      setDetallesOriginal({})
      setCabecerasOriginal({})
      setVentas(cabList)
      setVentasConPendientes({})
      setLoading(false)
      return
    }

    const grouped: Record<number, Detalle[]> = {}

    for (const row of (detAll ?? []) as any[]) {
      const d = row as unknown as Detalle
      const imp = d.importe ?? calcImporte(d.cantidad, d.precio_unitario)

      ;(grouped[d.venta_id] ||= []).push({
        ...d,
        importe: imp,
        productos: d.productos ?? null,
      })
    }

    setDetalles(grouped)
    setDetallesOriginal(cloneDetalles(grouped))
    setCabecerasOriginal(Object.fromEntries(cabList.map((v) => [v.id, { ...v }])))
    setVentasConPendientes({})

    const esBusquedaPorId = Boolean(filtrosAplicados.id?.trim())

    const filtradas = cabList.filter((v) =>
      esBusquedaPorId || mostrarIncompletas ? true : (grouped[v.id] ?? []).length > 0
    )

    setVentas(filtradas)

    if (esBusquedaPorId && cabList.length > 0 && (grouped[cabList[0].id] ?? []).length === 0) {
      setMensaje('La venta existe, pero actualmente no tiene líneas en detalle_venta.')
    } else if (!hayFiltroFuerte) {
      setMensaje('Mostrando las últimas 100 ventas. Usa filtros para buscar en todo el histórico.')
    }

    setLoading(false)
  }

  useEffect(() => {
    cargarDatos()
    return () => { solicitudActiva.current += 1 }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* utils */
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    if (e.target.name === 'id') permitirIdDeUrl.current = false
    setFiltros((prev) => ({ ...prev, [e.target.name]: e.target.value }))
  }
  const aplicarBusqueda = () => {
    permitirIdDeUrl.current = false
    void cargarDatos()
  }

  const totalLocalVenta = (ventaId: number) => {
    const arr = detalles[ventaId] || []
    return round2(arr.reduce((acc, d) => acc + calcImporte(d.cantidad, d.precio_unitario), 0))
  }

  /* edición CABECERA */
  const handleInputChangeCab = (id: number, field: keyof VentaCab, val: any) => {
    setVentas((prev) =>
      prev.map((v) => {
        if (v.id !== id) return v
        if (field === 'cantidad') return v // total no editable
        return { ...v, [field]: val }
      })
    )
  }

  const cabeceraCambiada = (v: VentaCab) => {
    const original = cabecerasOriginal[v.id]
    if (!original) return true
    return v.cliente_id !== original.cliente_id || v.fecha !== original.fecha ||
      v.empresa_id !== original.empresa_id || v.division_id !== original.division_id ||
      (v.observaciones ?? null) !== (original.observaciones ?? null)
  }

  // Un solo botón guarda cabecera, renglones y cobros en UNA transacción.
  // Cualquier fallo de validación, inventario o abono revierte la venta completa.
  const guardarVentaCompleta = async (venta: VentaCab) => {
    if (guardandoCabeceraId !== null || guardandoDetalleId !== null) return
    const originalCab = cabecerasOriginal[venta.id]
    if (!originalCab) return alert('Recarga la venta antes de guardar; falta su versión original.')
    if (venta.cliente_id == null || !clientes.some((c) => c.id === venta.cliente_id)) {
      return alert('Selecciona un cliente existente para guardar.')
    }
    const actuales = detalles[venta.id] || []
    const anteriores = detallesOriginal[venta.id] || []
    const modificados = actuales.filter((det) => {
      const anterior = anteriores.find((x) => x.id === det.id)
      return !anterior || !detalleEqual(det, anterior)
    })
    if (!cabeceraCambiada(venta) && modificados.length === 0) {
      return setMensaje(`La venta #${venta.id} ya está guardada. No hay cambios pendientes.`)
    }
    if (modificados.length && errorProductos) return alert(errorProductos)
    for (const det of modificados) {
      const error = validarDetalle(det)
      if (error) return alert(`Detalle ${det.id > 0 ? '#' + det.id : 'nuevo'}: ${error}`)
      if (det.forma_pago_id !== null && !formasPago.some((f) => Number(f.id) === det.forma_pago_id)) {
        return alert('Hay un método de pago que no existe en el catálogo.')
      }
    }
    const cobros = modificados.filter((det) => {
      const previo = anteriores.find((x) => x.id === det.id)
      return Boolean(previo && metodoEsPendiente(previo.forma_pago_id, formasPago) &&
        !metodoEsPendiente(det.forma_pago_id, formasPago))
    })
    const cambiaCliente = originalCab.cliente_id !== venta.cliente_id
    if (cambiaCliente) {
      const nombre = clientes.find((c) => c.id === venta.cliente_id)?.nombre || 'Cliente nuevo'
      if (!window.confirm(
        `Cambiar cliente de la venta #${venta.id} a «${nombre}» y guardar sus cambios?\n` +
        'Se trasladarán los pagos vinculados y se comprobará que la operación sea segura.'
      )) return
    }
    let fechaCobro: string | null = null
    if (cobros.length) {
      const fechaExistente = cobros.map((d) => cobrosEnCursoRef.current[`${venta.id}:${d.id}`]?.fecha)
        .find((v) => !!v)
      const propuesta = fechaExistente || fechaLocalHoy()
      const elegida = window.prompt(
        `Fecha REAL del cobro de ${cobros.length} renglón(es) de la venta #${venta.id} (AAAA-MM-DD):`,
        propuesta
      )
      if (elegida === null) return
      fechaCobro = elegida.trim()
      if (!fechaRealValida(fechaCobro) || fechaCobro > fechaLocalHoy() || fechaCobro < venta.fecha) {
        return alert(`Fecha de cobro inválida. Debe estar entre ${venta.fecha} y hoy.`)
      }
      const conceptos = cobros.map((det) => {
        const metodo = formasPago.find((f) => Number(f.id) === det.forma_pago_id)?.metodo || 'método'
        return `• Q${calcImporte(det.cantidad, det.precio_unitario).toFixed(2)} — ${metodo}`
      }).join('\n')
      if (!window.confirm(
        `Venta #${venta.id}. Confirmar dinero REALMENTE RECIBIDO el ${fechaCobro}:\n${conceptos}\n\n` +
        'Se guardarán todos los cambios en una sola operación y se registrará cada abono con recibo. ¿Confirmas?'
      )) return
    }

    const payload = modificados.map((det) => {
      const previo = anteriores.find((x) => x.id === det.id)
      const prod = productos.find((p) => p.id === det.producto_id) || det.productos
      const concepto = prod?.control_inventario
        ? (prod.nombre || '').trim()
        : (det.concepto || '').trim() || (prod?.nombre || '').trim()
      const necesitaCobro = Boolean(previo && metodoEsPendiente(previo.forma_pago_id, formasPago)
        && !metodoEsPendiente(det.forma_pago_id, formasPago))
      let solicitud: string | null = null
      if (necesitaCobro && fechaCobro) {
        const k = `${venta.id}:${det.id}`
        const clave = `${det.id}:${det.producto_id}:${det.cantidad}:${det.precio_unitario}:${det.forma_pago_id}:${det.documento || ''}:${fechaCobro}`
        const anterior = cobrosEnCursoRef.current[k]
        solicitud = anterior?.clave === clave ? anterior.solicitud : crypto.randomUUID()
        cobrosEnCursoRef.current[k] = { clave, solicitud, fecha: fechaCobro }
      }
      return {
        id: esDetalleNuevo(det) ? null : det.id,
        producto_id: det.producto_id,
        concepto,
        cantidad: toNum(det.cantidad),
        precio_unitario: toNum(det.precio_unitario),
        forma_pago_id: det.forma_pago_id,
        documento: det.documento,
        solicitud_id: solicitud,
        original: previo ? {
          producto_id: previo.producto_id, concepto: previo.concepto,
          cantidad: previo.cantidad, precio_unitario: previo.precio_unitario,
          importe: previo.importe, forma_pago_id: previo.forma_pago_id,
          documento: previo.documento,
        } : null,
      }
    })

    setGuardandoCabeceraId(venta.id)
    try {
      const { data, error } = await supabase.rpc('ventas_guardar_venta_completa', {
        p_venta_id: venta.id,
        p_cabecera_original: {
          fecha: originalCab.fecha, empresa_id: originalCab.empresa_id,
          division_id: originalCab.division_id, cliente_id: originalCab.cliente_id,
          observaciones: originalCab.observaciones,
        },
        p_cliente_id: venta.cliente_id,
        p_fecha: venta.fecha,
        p_empresa_id: venta.empresa_id,
        p_division_id: venta.division_id,
        p_observaciones: venta.observaciones,
        p_detalles: payload,
        p_fecha_cobro: fechaCobro,
      })
      if (error) throw new Error(error.message)
      const resultado = data as { venta_id?: number; total_venta?: number; recibos?: number[] } | null
      if (Number(resultado?.venta_id) !== venta.id) {
        throw new Error('La base no confirmó la venta. Revisa antes de repetir el cobro.')
      }
      const recibos = resultado?.recibos || []
      // La operación SQL ya terminó: cualquier fallo posterior NO revierte los cobros.
      cobros.forEach((det) => { delete cobrosEnCursoRef.current[`${venta.id}:${det.id}`] })
      await cargarDatos()
      if (recibos.length) {
        let pdfs = 0
        for (const id of recibos) {
          try {
            const nombre = clientes.find((c) => c.id === venta.cliente_id)
            const recibo = await leerReciboAbono(Number(id), nombre?.nombre || `Venta #${venta.id}`, nombre?.nit || null)
            await descargarReciboAbono(recibo)
            pdfs++
          } catch (errorPdf) {
            console.error('Recibo registrado, no se pudo descargar PDF',errorPdf)
          }
        }
        setMensaje(`Venta #${venta.id} GUARDADA. ${recibos.length} abono(s) AB- registrados; ${pdfs} PDF(s) descargados. ${pdfs < recibos.length ? 'Recupera los PDF restantes en Historial de abonos; NO repitas el cobro.' : ''}`)
      } else {
        setMensaje(`Venta #${venta.id} guardada completamente en Supabase (cabecera y ${modificados.length} detalle(s)).`)
      }
    } catch (error) {
      const motivo = error instanceof Error ? error.message : 'Error desconocido'
      alert(`No se pudo confirmar la edición de la venta #${venta.id}. ${motivo}\n` +
        (cobros.length ? 'Si se perdió la respuesta de red, REVISAR Historial de abonos y RECARGAR antes de intentar otra vez. Nunca registrar dos veces el mismo cobro.' : 'Ningún cambio debe confirmarse si falló la transacción SQL.'))
      console.error(error)
    } finally {
      setGuardandoCabeceraId(null)
    }
  }

  /* edición DETALLE */
  const handleInputChangeDet = (
    ventaId: number,
    detId: number,
    field: keyof Detalle,
    value: any
  ) => {
    setDetalles((prev) => {
      const copia = { ...prev }
      const arr = [...(copia[ventaId] || [])]
      const idx = arr.findIndex((d) => d.id === detId)

      if (idx >= 0) {
        const d = { ...arr[idx] }

        if (field === 'cantidad' || field === 'precio_unitario') {
          if (field === 'cantidad') d.cantidad = Number(value)
          if (field === 'precio_unitario') d.precio_unitario = Number(value)
          d.importe = calcImporte(d.cantidad, d.precio_unitario)
        } else if (field === 'producto_id') {
          const nuevoProductoId = value ? Number(value) : null
          const cambioProducto = d.producto_id !== nuevoProductoId
          const prod = productos.find((p) => p.id === nuevoProductoId) || null

          d.producto_id = nuevoProductoId
          d.productos = prod

          // IMPORTANTE: seleccionar otro producto cambia el producto REAL de la
          // venta. Sincronizar también la descripción; no conservar el nombre
          // del artículo anterior (el inventario se relaciona por producto_id).
          if (cambioProducto && prod?.nombre) {
            d.concepto = prod.nombre.trim()
          }
        } else if (field === 'forma_pago_id') {
          d.forma_pago_id = value ? Number(value) : null
        } else {
          ;(d as any)[field] = value
        }

        arr[idx] = d
        copia[ventaId] = arr
      }

      return copia
    })

    marcarPendiente(ventaId, true)
  }

  const agregarDetalle = (ventaId: number) => {
    setDetalles((prev) => ({
      ...prev,
      [ventaId]: [...(prev[ventaId] || []), detalleVacio(ventaId)],
    }))

    marcarPendiente(ventaId, true)
  }

  const quitarDetalleLocal = (ventaId: number, detId: number) => {
    const restantes = (detalles[ventaId] || []).filter((d) => d.id !== detId)
    setDetalles((prev) => ({ ...prev, [ventaId]: restantes }))
    marcarPendiente(ventaId, restantes.some((d) => {
      const original = (detallesOriginal[ventaId] || []).find((x) => x.id === d.id)
      return !original || !detalleEqual(d, original)
    }))
  }

  const validarDetalle = (det: Detalle) => {
    const prod = productos.find((p) => p.id === det.producto_id) || det.productos
    if (det.producto_id != null && !prod) return 'El producto seleccionado no está cargado en el catálogo.'
    if (!prod && !(det.concepto || '').trim()) return 'Selecciona un producto o indica un concepto.'
    if (!Number.isFinite(toNum(det.cantidad)) || toNum(det.cantidad) <= 0) return 'La cantidad debe ser mayor que cero.'
    if (!Number.isFinite(toNum(det.precio_unitario)) || toNum(det.precio_unitario) < 0) return 'Precio unitario inválido.'
    return ''
  }

  const eliminarDetalle = async (ventaId: number, detId: number) => {
    if (detId < 0) {
      quitarDetalleLocal(ventaId, detId)
      return
    }
    if (guardandoDetalleId !== null || guardandoCabeceraId !== null) return
    const ventaActual = ventas.find((v) => v.id === ventaId)
    if (ventasConPendientes[ventaId] || (ventaActual && cabeceraCambiada(ventaActual))) {
      alert('Primero guarda los cambios pendientes de esta venta antes de eliminar un renglón.')
      return
    }
    if (!window.confirm('¿Eliminar definitivamente esta línea? El inventario se ajustará en la misma transacción.')) return

    setGuardandoDetalleId(detId)
    try {
      const { data, error } = await supabase.rpc('ventas_eliminar_detalle_seguro', {
        p_venta_id: ventaId, p_detalle_id: detId,
      }).single()
      if (error) throw new Error(error.message)
      const total = Number((data as { total_venta: number } | null)?.total_venta || 0)
      setDetalles((prev) => ({ ...prev, [ventaId]: (prev[ventaId] || []).filter((x) => x.id !== detId) }))
      setDetallesOriginal((prev) => ({ ...prev, [ventaId]: (prev[ventaId] || []).filter((x) => x.id !== detId) }))
      setVentas((prev) => prev.map((v) => v.id === ventaId ? { ...v, cantidad: total } : v))
      setMensaje(`Detalle #${detId} eliminado con su ajuste de inventario y total.`)
    } catch (error) {
      const motivo = error instanceof Error ? error.message : 'Error desconocido'
      alert(`No se pudo eliminar el detalle. ${motivo}`)
      console.error(error)
    } finally {
      setGuardandoDetalleId(null)
    }
  }

  /* UI */
  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="flex justify-center mb-4">
        <Image src="/logo.png" alt="Logo" width={160} height={64} />
      </div>

      <h1 className="text-2xl font-bold mb-2">🧾 Ventas Registradas</h1>
      <p className="text-sm text-gray-600 mb-4">Edita la cabecera y los renglones. Pulsa una sola vez «Guardar venta» en el detalle correspondiente.</p>

      <div className="grid grid-cols-1 md:grid-cols-8 gap-4 mb-4">
        <select
          name="empresa_id"
          value={filtros.empresa_id}
          onChange={handleChange}
          className="border p-2"
        >
          <option value="">Todas las Empresas</option>
          {empresas.map((e) => (
            <option key={e.id} value={e.id}>
              {e.nombre}
            </option>
          ))}
        </select>

        <select
          name="division_id"
          value={filtros.division_id}
          onChange={handleChange}
          className="border p-2"
        >
          <option value="">Todas las Divisiones</option>
          {divisiones.map((d) => (
            <option key={d.id} value={d.id}>
              {d.nombre}
            </option>
          ))}
        </select>

        <input
          type="date"
          name="desde"
          value={filtros.desde}
          onChange={handleChange}
          className="border p-2"
        />

        <input
          type="date"
          name="hasta"
          value={filtros.hasta}
          onChange={handleChange}
          className="border p-2"
        />

        <input
          type="text"
          name="cliente_nombre"
          placeholder="Cliente"
          value={filtros.cliente_nombre}
          onChange={handleChange}
          className="border p-2"
        />

        <input
          type="text"
          name="cliente_nit"
          placeholder="NIT"
          value={filtros.cliente_nit}
          onChange={handleChange}
          className="border p-2"
        />

        <input
          type="text"
          name="id"
          placeholder="ID"
          value={filtros.id}
          onChange={handleChange}
          className="border p-2"
        />
      </div>

      <div className="mb-6 flex items-center gap-4">
        <button
          onClick={aplicarBusqueda}
          disabled={loading}
          className="bg-blue-600 disabled:bg-blue-400 text-white px-4 py-2 rounded"
        >
          {loading ? 'Cargando...' : '🔍 Aplicar Filtros'}
        </button>

        <label className="inline-flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={mostrarIncompletas}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMostrarIncompletas(e.target.checked)}
          />
          Mostrar ventas sin detalle
        </label>

        <a href="/menu" className="ml-auto inline-block bg-gray-700 text-white px-4 py-2 rounded">
          ⬅ Volver al Menú Principal
        </a>
      </div>

      {mensaje ? (
        <div className="mb-4 border rounded bg-yellow-50 text-yellow-900 px-3 py-2 text-sm">
          {mensaje}
        </div>
      ) : null}

      {errorClientes ? (
        <div className="mb-4 border rounded bg-red-50 text-red-800 px-3 py-2 text-sm">
          {errorClientes}
        </div>
      ) : null}
      {errorProductos ? (
        <div role="alert" className="mb-4 border rounded bg-red-50 text-red-800 px-3 py-2 text-sm">
          {errorProductos}
        </div>
      ) : null}

      <table className="w-full border text-sm text-left mb-8">
        <thead className="bg-gray-200">
          <tr>
            <th className="p-2">ID</th>
            <th className="p-2">Fecha</th>
            <th className="p-2">Empresa</th>
            <th className="p-2">División</th>
            <th className="p-2">Cliente</th>
            <th className="p-2">NIT</th>
            <th className="p-2">Total</th>
            <th className="p-2">Observaciones</th>
          </tr>
        </thead>

        <tbody>
          {!loading && ventas.length === 0 ? (
            <tr>
              <td colSpan={8} className="p-4 text-center text-gray-500">
                No hay ventas para mostrar. Usa filtros o marca “Mostrar ventas sin detalle”.
              </td>
            </tr>
          ) : null}

          {ventas.map((v) => (
            <tr key={v.id} className="border-t">
              <td className="p-2">{v.id}</td>

              <td className="p-2">
                <input
                  type="date"
                  className="border p-1"
                  value={v.fecha}
                  onChange={(ev: React.ChangeEvent<HTMLInputElement>) => handleInputChangeCab(v.id, 'fecha', ev.target.value)}
                />
              </td>

              <td className="p-2">
                <select
                  className="border p-1"
                  value={v.empresa_id ?? ''}
                  onChange={(ev: React.ChangeEvent<HTMLSelectElement>) =>
                    handleInputChangeCab(
                      v.id,
                      'empresa_id',
                      ev.target.value ? Number(ev.target.value) : null
                    )
                  }
                >
                  <option value="">—</option>
                  {empresas.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.nombre}
                    </option>
                  ))}
                </select>
              </td>

              <td className="p-2">
                <select
                  className="border p-1"
                  value={v.division_id ?? ''}
                  onChange={(ev: React.ChangeEvent<HTMLSelectElement>) =>
                    handleInputChangeCab(
                      v.id,
                      'division_id',
                      ev.target.value ? Number(ev.target.value) : null
                    )
                  }
                >
                  <option value="">—</option>
                  {divisiones.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.nombre}
                    </option>
                  ))}
                </select>
              </td>

              <td className="p-2">
                <select
                  className="border p-1 min-w-[190px] max-w-[270px]"
                  value={v.cliente_id ?? ''}
                  disabled={clientes.length === 0 || guardandoCabeceraId !== null}
                  title="El cambio se guardará junto con la venta. Los pagos vinculados se trasladan de manera segura."
                  onChange={(ev: React.ChangeEvent<HTMLSelectElement>) =>
                    handleInputChangeCab(v.id, 'cliente_id',
                      ev.target.value ? Number(ev.target.value) : null)
                  }
                >
                  <option value="" disabled>— Selecciona cliente —</option>
                  {v.cliente_id != null && !clientes.some((c) => c.id === v.cliente_id) && (
                    <option value={v.cliente_id}>
                      {v.clientes?.nombre ?? `Cliente #${v.cliente_id}`}
                    </option>
                  )}
                  {clientes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre}{c.nit ? ` · ${c.nit}` : ''} (#{c.id})
                    </option>
                  ))}
                </select>
                {v.cliente_id !== v.cliente_id_original ? (
                  <div className="text-[11px] text-amber-700 mt-1">
                    Cambio pendiente de guardar
                  </div>
                ) : null}
              </td>
              <td className="p-2">
                {clientes.find((c) => c.id === v.cliente_id)?.nit ??
                  (v.cliente_id === v.cliente_id_original ? v.clientes?.nit : null) ?? '—'}
              </td>

              <td className="p-2">
                <input
                  type="number"
                  className="border p-1 w-24 bg-gray-100"
                  value={Number((detalles[v.id]?.length ? totalLocalVenta(v.id) : v.cantidad ?? 0).toFixed(2))}
                  readOnly
                />
              </td>

              <td className="p-2">
                <input
                  className="border p-1 w-56"
                  value={v.observaciones ?? ''}
                  onChange={(ev: React.ChangeEvent<HTMLInputElement>) => handleInputChangeCab(v.id, 'observaciones', ev.target.value)}
                />
              </td>


            </tr>
          ))}
        </tbody>
      </table>

      {ventas.map((v) => (
        <div key={`det-${v.id}`} className="mb-6 border p-3 rounded bg-gray-50">
          <div className="flex items-center justify-between mb-2">
            <h3 className="font-semibold">📦 Detalles de Venta #{v.id}</h3>

            <div className="flex items-center gap-2">
              <span className="text-xs text-gray-600">
                Total detalles: Q{totalLocalVenta(v.id).toFixed(2)}
              </span>

              <button
                type="button"
                onClick={() => agregarDetalle(v.id)}
                disabled={guardandoCabeceraId !== null || guardandoDetalleId !== null}
                className="bg-blue-600 disabled:bg-gray-400 text-white px-3 py-1 rounded text-xs"
              >
                + Agregar detalle
              </button>
              {cabeceraCambiada(v) || ventasConPendientes[v.id] ? (
                <span className="text-xs font-semibold text-amber-800">Cambios sin guardar</span>
              ) : null}
              <button
                type="button"
                onClick={() => guardarVentaCompleta(v)}
                disabled={guardandoCabeceraId !== null || guardandoDetalleId !== null ||
                  (!cabeceraCambiada(v) && !ventasConPendientes[v.id])}
                className="bg-green-700 disabled:bg-gray-400 text-white px-3 py-1 rounded text-xs font-semibold"
              >
                {guardandoCabeceraId === v.id ? 'Guardando venta...' : `Guardar venta #${v.id}`}
              </button>
            </div>
          </div>

          <table className="w-full text-sm border">
            <thead className="bg-gray-200">
              <tr>
                <th className="p-2 text-left">Producto real (inventario)</th>
                <th className="p-2 text-left">Concepto / descripción</th>
                <th className="p-2 text-left">Cantidad</th>
                <th className="p-2 text-left">Precio Unit.</th>
                <th className="p-2 text-left">Importe</th>
                <th className="p-2 text-left">Pago</th>
                <th className="p-2 text-left">Documento</th>
                <th className="p-2 text-left">Acciones</th>
              </tr>
            </thead>

            <tbody>
              {(detalles[v.id] || []).map((d) => {
                const prodSel = productos.find((p) => p.id === d.producto_id) || d.productos
                const controlaInventario = Boolean(d.producto_id && prodSel?.control_inventario)
                const nombreCatalogo = (prodSel?.nombre || '').trim()
                const conceptoDistinto = controlaInventario && nombreCatalogo &&
                  normalizarNombre(d.concepto) !== normalizarNombre(nombreCatalogo)
                const invBadge =
                  controlaInventario ? (
                    <span className="ml-2 text-[10px] bg-emerald-600 text-white px-1.5 py-0.5 rounded">
                      inv
                    </span>
                  ) : null

                const importeUI = calcImporte(d.cantidad, d.precio_unitario)

                return (
                  <tr key={d.id} className="border-t">
                    <td className="p-2">
                      <select
                        className="border p-1 w-full"
                        value={d.producto_id ?? ''}
                        disabled={Boolean(errorProductos) || guardandoDetalleId !== null || guardandoCabeceraId !== null}
                        title="Este selector determina el producto real de la venta y su inventario. El concepto es solo una descripción."
                        onChange={(ev: React.ChangeEvent<HTMLSelectElement>) => {
                          const nuevoId = ev.target.value ? Number(ev.target.value) : null
                          if (nuevoId === d.producto_id) return
                          if (!esDetalleNuevo(d) && (controlaInventario || productos.find((p) => p.id === nuevoId)?.control_inventario)) {
                            const acepta = window.confirm(
                              'Vas a cambiar el producto real de esta venta. La cantidad dejará de corresponder al producto anterior y se asociará al nuevo al guardar. ¿Continuar?'
                            )
                            if (!acepta) return
                          }
                          handleInputChangeDet(v.id, d.id, 'producto_id', nuevoId)
                        }}
                      >
                        <option value="">— Sin producto —</option>

                        {d.producto_id && !productos.some((p) => p.id === d.producto_id) && (
                          <option value={d.producto_id}>
                            {prodSel?.nombre || `Producto #${d.producto_id}`} (no cargado)
                          </option>
                        )}
                        {productos.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.sku ? `${p.sku} — ` : ''}{p.nombre ?? `#${p.id}`}
                          </option>
                        ))}
                      </select>

                      {prodSel ? (
                        <div className="text-xs text-gray-600">
                          {(prodSel.sku ? `SKU: ${prodSel.sku}` : '') +
                            (prodSel.sku && prodSel.unidad ? ' · ' : '') +
                            (prodSel.unidad ? `Unidad: ${prodSel.unidad}` : '')}
                          {invBadge}
                        </div>
                      ) : null}
                    </td>

                    <td className="p-2">
                      <input
                        className={`border p-1 w-full ${controlaInventario ? 'bg-gray-100 text-gray-700' : ''}`}
                        value={d.concepto ?? ''}
                        readOnly={controlaInventario}
                        title={controlaInventario
                          ? 'Para cambiar este producto controlado, utiliza el selector Producto real. El texto no modifica inventario.'
                          : 'Descripción libre: no sustituye al identificador del producto.'}
                        onChange={(ev: React.ChangeEvent<HTMLInputElement>) =>
                          handleInputChangeDet(v.id, d.id, 'concepto', ev.target.value)
                        }
                      />
                      {controlaInventario && !conceptoDistinto && (
                        <div className="text-[11px] text-gray-600 mt-1">
                          Vinculado al producto seleccionado.
                        </div>
                      )}
                      {conceptoDistinto && (
                        <div role="alert" className="text-[11px] text-amber-800 mt-1">
                          <div>
                            Descripción histórica distinta del producto real: «{nombreCatalogo}».
                          </div>
                          <button
                            type="button"
                            className="mt-1 border border-amber-700 rounded px-1.5 py-0.5 bg-amber-50"
                            onClick={() => handleInputChangeDet(v.id, d.id, 'concepto', nombreCatalogo)}
                          >
                            Corregir descripción
                          </button>
                        </div>
                      )}
                    </td>

                    <td className="p-2">
                      <input
                        type="number"
                        className="border p-1 w-20"
                        value={toNum(d.cantidad)}
                        onChange={(ev: React.ChangeEvent<HTMLInputElement>) =>
                          handleInputChangeDet(v.id, d.id, 'cantidad', Number(ev.target.value))
                        }
                      />
                    </td>

                    <td className="p-2">
                      <input
                        type="number"
                        className="border p-1 w-24"
                        value={toNum(d.precio_unitario)}
                        onChange={(ev: React.ChangeEvent<HTMLInputElement>) =>
                          handleInputChangeDet(
                            v.id,
                            d.id,
                            'precio_unitario',
                            Number(ev.target.value)
                          )
                        }
                      />
                    </td>

                    <td className="p-2">Q{importeUI.toFixed(2)}</td>

                    <td className="p-2">
                      <select
                        className="border p-1"
                        value={d.forma_pago_id ?? ''}
                        onChange={(ev: React.ChangeEvent<HTMLSelectElement>) =>
                          handleInputChangeDet(
                            v.id,
                            d.id,
                            'forma_pago_id',
                            ev.target.value ? Number(ev.target.value) : null
                          )
                        }
                      >
                        <option value="">—</option>

                        {formasPago.map((fp) => (
                          <option key={fp.id} value={fp.id}>
                            {fp.metodo}
                          </option>
                        ))}
                      </select>
                      {(detallesOriginal[v.id] || []).some((x) =>
                        x.id === d.id && metodoEsPendiente(x.forma_pago_id, formasPago)
                      ) && !metodoEsPendiente(d.forma_pago_id, formasPago) ? (
                        <div className="text-xs text-blue-800 mt-1 max-w-44">
                          Con «Guardar venta» se pedirá fecha y se registrará el abono en el historial.
                        </div>
                      ) : null}
                    </td>

                    <td className="p-2">
                      <input
                        className="border p-1 w-40"
                        value={d.documento ?? ''}
                        onChange={(ev: React.ChangeEvent<HTMLInputElement>) =>
                          handleInputChangeDet(v.id, d.id, 'documento', ev.target.value)
                        }
                      />
                    </td>

                    <td className="p-2">
                      <div className="flex flex-col gap-1">
                        <button
                          onClick={() => eliminarDetalle(v.id, d.id)}
                          className="bg-red-600 text-white px-2 py-1 rounded text-xs"
                        >
                          {esDetalleNuevo(d) ? 'Quitar' : 'Eliminar'}
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}

              {(detalles[v.id] || []).length === 0 && (
                <tr>
                  <td colSpan={8} className="p-3 text-gray-500">
                    Esta venta no tiene detalles. Usa “Agregar detalle” para crear una línea.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  )
}
