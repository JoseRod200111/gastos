'use client'

import { Suspense, useEffect, useMemo, useState, useCallback, useRef } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { supabase } from '@/lib/supabaseClient'
import { calcularSaldoVenta, distribuirAbonosGenerales, esMetodoPendiente, redondearCentavos, esCobroAutomaticoDeDetalle, esCobroDeDetalleConvertido, ReferenciaDetallePago } from '@/lib/ventasSaldos'
import { obtenerAbonosGeneralesPorCliente } from '@/lib/ventasPagosGenerales'
import { descargarReciboAbono, leerReciboAbono } from '@/lib/ventasRecibosAbono'

export const dynamic = 'force-dynamic'

type VentaRow = {
  venta_id: number
  fecha: string
  credito: number
  abonado: number
  saldo: number
  requiereRevision: boolean
}

type ProductoObj = {
  nombre: string | null
  sku: string | null
  unidad: string | null
  control_inventario: boolean | null
} | null

type FormaPagoObj = {
  metodo: string | null
} | null

type Detalle = {
  id: number
  venta_id: number
  producto_id: number | null
  concepto: string
  cantidad: number
  precio_unitario: number
  importe: number
  documento: string | null
  productos?: ProductoObj
  forma_pago?: FormaPagoObj
}

type MetodoPago = {
  id: number
  metodo: string
}

type ClienteInfo = {
  nombre: string
  nit: string | null
}

const toNum = (v: any) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

const formatoQ = (n: number | null | undefined) => `Q${round2(toNum(n)).toFixed(2)}`

const PAGE_SIZE = 1000

function chunkArray<T>(arr: T[], size: number) {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

async function fetchAllDetalleVentaCliente(clienteId: number) {
  const all: any[] = []
  let from = 0

  while (true) {
    const { data, error } = await supabase
      .from('detalle_venta')
      .select(
        `
        id,
        venta_id,
        importe,
        forma_pago_id,
        documento,
        forma_pago ( metodo ),
        ventas!inner ( id, cliente_id, fecha )
      `
      )
      .eq('ventas.cliente_id', clienteId)
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1)

    if (error) return { data: all, error }

    all.push(...((data || []) as any[]))
    if (!data || data.length < PAGE_SIZE) break
    from += PAGE_SIZE
  }

  return { data: all, error: null }
}

async function fetchAllPagosVenta(ventaIds: number[]) {
  const all: any[] = []
  const ids = Array.from(new Set(ventaIds.filter((id) => Number.isFinite(id) && id > 0)))

  for (const chunk of chunkArray(ids, 300)) {
    let from = 0

    while (true) {
      const { data, error } = await supabase
        .from('pagos_venta')
        .select('venta_id, monto, observaciones')
        .in('venta_id', chunk)
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1)

      if (error) return { data: all, error }

      all.push(...((data || []) as any[]))
      if (!data || data.length < PAGE_SIZE) break
      from += PAGE_SIZE
    }
  }

  return { data: all, error: null }
}


async function fetchLogoDataUrl(): Promise<string | null> {
  try {
    const res = await fetch('/logo.png')
    const blob = await res.blob()

    return await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

function nombreArchivo(clienteId: number) {
  const now = new Date()
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`)

  return `deudas_cliente_${clienteId}_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.pdf`
}

function VistaDeudasClienteInner() {
  const sp = useSearchParams()
  const clienteId = Number(sp.get('cliente_id') || 0)
  const nombreParam = sp.get('nombre') || ''

  const [cliente, setCliente] = useState<ClienteInfo>({
    nombre: nombreParam || '',
    nit: null,
  })

  const [ventas, setVentas] = useState<VentaRow[]>([])
  const [detalles, setDetalles] = useState<Record<number, Detalle[]>>({})
  const [metodos, setMetodos] = useState<MetodoPago[]>([])

  const [loading, setLoading] = useState(false)
  const [loadingPago, setLoadingPago] = useState(false)
  const [generando, setGenerando] = useState(false)
  const [fechaDesde, setFechaDesde] = useState('')
  const [fechaHasta, setFechaHasta] = useState('')
  const [mensajeRegistro, setMensajeRegistro] = useState('')
  const solicitudRef = useRef<string | null>(null)

  const [pago, setPago] = useState({
    modo: 'auto' as 'auto' | 'venta',
    venta_id: '' as string | number,
    fecha: (() => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` })(),
    metodo_pago_id: '' as string | number,
    monto: '' as string,
    documento: '',
    observaciones: '',
  })

  const totales = useMemo(() => {
    const tCred = ventas.reduce((s, v) => s + toNum(v.credito), 0)
    const tAbo = ventas.reduce((s, v) => s + toNum(v.abonado), 0)
    const tSal = ventas.reduce((s, v) => s + toNum(v.saldo), 0)

    return {
      tCred: round2(tCred),
      tAbo: round2(tAbo),
      tSal: round2(tSal),
    }
  }, [ventas])

  // El filtro NO reasigna pagos: los saldos ya fueron calculados sobre
  // todas las ventas y todos los abonos del cliente, sin recortarlos por fecha.
  const ventasFiltradas = useMemo(() => ventas.filter((v) =>
    (!fechaDesde || v.fecha >= fechaDesde) && (!fechaHasta || v.fecha <= fechaHasta)
  ), [ventas, fechaDesde, fechaHasta])
  const totalesFiltro = useMemo(() => ({
    tCred: round2(ventasFiltradas.reduce((n,v) => n+v.credito,0)),
    tAbo: round2(ventasFiltradas.reduce((n,v) => n+v.abonado,0)),
    tSal: round2(ventasFiltradas.reduce((n,v) => n+v.saldo,0)),
  }), [ventasFiltradas])

  const cargarCliente = useCallback(async (id: number) => {
    const { data, error } = await supabase
      .from('clientes')
      .select('nombre, nit')
      .eq('id', id)
      .single()

    if (!error && data) {
      setCliente({
        nombre: data.nombre || `Cliente #${id}`,
        nit: data.nit || null,
      })
    }
  }, [])

  const cargarMetodosPago = useCallback(async () => {
    const { data, error } = await supabase
      .from('forma_pago')
      .select('id, metodo')
      .order('metodo', { ascending: true })

    if (error) return

    const all = (data || []) as MetodoPago[]
    const pendiente = all.find((m) => m.metodo.toLowerCase().includes('pendiente de pago'))

    setMetodos(all.filter((m) => m.id !== pendiente?.id))
  }, [])

  const cargarVentasCredito = useCallback(async (id: number) => {
    setLoading(true)

    try {
      const { data: metodosPendientes, error: mpErr } = await supabase
        .from('forma_pago')
        .select('id, metodo')
        .ilike('metodo', '%pendiente%')

      if (mpErr) {
        console.error('Error cargando método pendiente:', mpErr)
        setVentas([])
        return
      }

      const idsPendientes = new Set(
        ((metodosPendientes || []) as { id: number }[]).map((m) => Number(m.id))
      )

      const { data: rowsDV, error: dvErr } = await fetchAllDetalleVentaCliente(id)

      if (dvErr) {
        console.error(dvErr)
        setVentas([])
        return
      }

      type Tmp = {
        [k: number]: {
          fecha: string
          credito: number
          total: number
          abonado: number
          tienePendiente: boolean
        }
      }

      const agg: Tmp = {}

      for (const r of (rowsDV || []) as any[]) {
        const vId = Number(r.venta_id)
        const ventaRel = Array.isArray(r.ventas) ? r.ventas[0] : r.ventas
        const fecha = ventaRel?.fecha as string
        const fpId = r.forma_pago_id == null ? null : Number(r.forma_pago_id)
        const formaPagoRel = Array.isArray(r.forma_pago) ? r.forma_pago[0] : r.forma_pago
        const metodo = String(formaPagoRel?.metodo || '').toLowerCase()
        const imp = toNum(r.importe)

        const esPendiente = esMetodoPendiente(fpId, metodo, idsPendientes)

        if (!vId) continue

        if (!agg[vId]) {
          agg[vId] = {
            fecha,
            credito: 0,
            total: 0,
            abonado: 0,
            tienePendiente: false,
          }
        }

        // No atribuir al crédito líneas cobradas de contado.
        // Un abono registrado tampoco convierte una venta de contado en deuda.
        agg[vId].total += imp
        if (esPendiente) agg[vId].credito += imp
        agg[vId].tienePendiente = agg[vId].tienePendiente || esPendiente
      }

      const detallesPorId = new Map<number, ReferenciaDetallePago>()
      for (const d of rowsDV || []) {
        const forma = Array.isArray(d.forma_pago) ? d.forma_pago[0] : d.forma_pago
        detallesPorId.set(Number(d.id), {
          id:Number(d.id),venta_id:Number(d.venta_id),importe:Number(d.importe),
          forma_pago_id:d.forma_pago_id == null ? null : Number(d.forma_pago_id),
          metodo:forma?.metodo || null,
        })
      }

      const vIds = Object.keys(agg).map(Number)

      if (vIds.length > 0) {
        const { data: pagosRows, error: pErr } = await fetchAllPagosVenta(vIds)

        if (pErr) {
          throw new Error(`No se pudieron consultar los abonos: ${pErr.message}`)
        }
        if (!pErr) {
          for (const pr of pagosRows || []) {
            if (esCobroAutomaticoDeDetalle((pr as any).observaciones) || esCobroDeDetalleConvertido(pr as any, detallesPorId)) continue
            const ventaId = Number((pr as any).venta_id)
            const m = toNum((pr as any).monto)

            if (agg[ventaId]) {
              agg[ventaId].abonado += m
            }
          }
        }
      }

      // Los abonos generales (venta_id NULL) deben reducir una sola vez la
      // deuda más antigua del cliente. Nunca crean deuda nueva.
      const generales = await obtenerAbonosGeneralesPorCliente([id])
      const montoGeneral = generales[id] || 0
      const reparto = distribuirAbonosGenerales(
        Object.entries(agg).map(([venta_id, v]) => ({
          venta_id: Number(venta_id), fecha: v.fecha, credito: v.credito, abonado: v.abonado,
        })), montoGeneral
      )
      for (const [ventaId, monto] of Object.entries(reparto)) {
        agg[Number(ventaId)].abonado += monto
      }

      const final: VentaRow[] = Object.entries(agg)
        .map(([venta_id, v]) => {
          const resultado = calcularSaldoVenta([
            { importe: v.credito, forma_pago_id: null, metodo: 'Pendiente de Pago' },
            { importe: redondearCentavos(v.total - v.credito), forma_pago_id: null, metodo: 'Contado' },
          ], v.abonado)
          return {
            venta_id: Number(venta_id),
            fecha: v.fecha,
            credito: resultado.credito,
            abonado: resultado.abonado,
            saldo: resultado.saldo,
            requiereRevision: resultado.requiereRevision,
          }
        })
        .filter((v) => v.saldo > 0.000001)

      final.sort((a, b) => {
        const fa = new Date(a.fecha).getTime()
        const fb = new Date(b.fecha).getTime()
        if (fa !== fb) return fa - fb
        return a.venta_id - b.venta_id
      })

      setVentas(final)
    } catch (error) {
      console.error('Error calculando deudas de cliente:', error)
      setVentas([])
      alert('No se pudo verificar el saldo. No se permiten abonos hasta recargar correctamente.')
    } finally {
      setLoading(false)
    }
  }, [])

  const cargarDetalles = useCallback(async (ids: number[]) => {
    if (ids.length === 0) {
      setDetalles({})
      return
    }

    const { data, error } = await supabase
      .from('detalle_venta')
      .select(`
        id,
        venta_id,
        producto_id,
        concepto,
        cantidad,
        precio_unitario,
        importe,
        documento,
        productos (
          nombre,
          sku,
          unidad,
          control_inventario
        ),
        forma_pago (
          metodo
        )
      `)
      .in('venta_id', ids)

    if (error) {
      console.error('Error cargando detalles:', error)
      setDetalles({})
      return
    }

    const normalizeRel = <T,>(r: T | T[] | null | undefined): T | null => {
      if (!r) return null
      return Array.isArray(r) ? (r[0] ?? null) : r
    }

    const byVenta: Record<number, Detalle[]> = {}

    for (const raw of (data || []) as any[]) {
      const d: Detalle = {
        id: raw.id,
        venta_id: raw.venta_id,
        producto_id: raw.producto_id,
        concepto: raw.concepto,
        cantidad: toNum(raw.cantidad),
        precio_unitario: toNum(raw.precio_unitario),
        importe: toNum(raw.importe),
        documento: raw.documento || null,
        productos: normalizeRel(raw.productos) as ProductoObj,
        forma_pago: normalizeRel(raw.forma_pago) as FormaPagoObj,
      }

      ;(byVenta[d.venta_id] ||= []).push(d)
    }

    Object.values(byVenta).forEach((arr) => arr.sort((a, b) => a.id - b.id))
    setDetalles(byVenta)
  }, [])

  useEffect(() => {
    if (!clienteId) return

    cargarCliente(clienteId)
    cargarMetodosPago()
    cargarVentasCredito(clienteId)
  }, [clienteId, cargarCliente, cargarMetodosPago, cargarVentasCredito])

  useEffect(() => {
    const ids = ventas.map((v) => v.venta_id)
    cargarDetalles(ids)
  }, [ventas, cargarDetalles])

  async function registrarPago() {
    if (!clienteId || loadingPago) return
    const monto = Number(pago.monto)
    if (!Number.isFinite(monto) || monto <= 0 || round2(monto) !== monto) {
      alert('Ingresa un monto mayor que cero, con máximo dos decimales.'); return
    }
    if (!pago.fecha) { alert('Selecciona la fecha del abono.'); return }
    if (!pago.metodo_pago_id) { alert('Selecciona el método de pago.'); return }

    const ventasConSaldo = ventas.filter((v) => v.saldo > 0 && !v.requiereRevision)
    if (ventasConSaldo.length === 0) { alert('No hay ventas con saldo disponible.'); return }
    const aplicaciones: { venta_id: number, monto: number }[] = []
    let restante = round2(monto)
    if (pago.modo === 'venta') {
      const elegida = ventasConSaldo.find(v => v.venta_id === Number(pago.venta_id))
      if (!elegida) { alert('Selecciona una venta con saldo.'); return }
      if (restante > elegida.saldo + 0.001) {
        alert(`El monto supera el saldo de esa venta (${formatoQ(elegida.saldo)}).`); return
      }
      aplicaciones.push({ venta_id: elegida.venta_id, monto: restante })
    } else {
      for (const v of ventasConSaldo) {
        if (restante <= 0) break
        const aplicar = round2(Math.min(v.saldo, restante))
        if (aplicar > 0) aplicaciones.push({ venta_id: v.venta_id, monto: aplicar })
        restante = round2(restante-aplicar)
      }
      if (restante > 0) {
        alert(`El abono supera el saldo del cliente en ${formatoQ(restante)}.`); return
      }
    }
    if (aplicaciones.length === 0) { alert('El abono no tiene ventas a las que aplicarse.'); return }

    setLoadingPago(true)
    setMensajeRegistro('')
    let reciboId: number | null = null
    try {
      // ID permanente durante reintentos de la misma operación: previene abonos
      // duplicados ante pérdida de conexión justo después de guardar.
      if (!solicitudRef.current) solicitudRef.current = crypto.randomUUID()
      const { data, error } = await supabase.rpc('ventas_registrar_abono_con_recibo', {
        p_solicitud_id: solicitudRef.current,
        p_cliente_id: clienteId,
        p_fecha: pago.fecha,
        p_modo: pago.modo === 'venta' ? 'VENTA' : 'AUTO',
        p_metodo_pago_id: Number(pago.metodo_pago_id),
        p_documento: pago.documento.trim() || null,
        p_observaciones: pago.observaciones.trim() || null,
        p_monto: round2(monto),
        p_aplicaciones: aplicaciones,
      })
      if (error) throw new Error(error.message)
      reciboId = Number(data)
      if (!Number.isInteger(reciboId) || reciboId <= 0) {
        throw new Error('Supabase no devolvió un folio válido. Revisa el historial antes de repetir la operación.')
      }
      // Desde aquí la operación ha sido CONFIRMADA en la base de datos.
      solicitudRef.current = null
      setPago((p) => ({ ...p, monto: '', documento: '', observaciones: '', venta_id: '' }))
      setMensajeRegistro(`Abono registrado con folio AB-${reciboId}.`)
    } catch (e: unknown) {
      console.error('No se confirmó el registro del abono:', e)
      alert(`No se confirmó el abono: ${e instanceof Error ? e.message : String(e)}. Si hubo un corte de conexión, reintenta sin cambiar los datos; el folio de solicitud evita duplicaciones.`)
      setLoadingPago(false)
      return
    }

    // Fallos de lectura o descarga no revierten un abono YA GUARDADO.
    try {
      const comprobante = await leerReciboAbono(reciboId, cliente.nombre || `Cliente #${clienteId}`, cliente.nit)
      await descargarReciboAbono(comprobante)
      setMensajeRegistro(`Abono AB-${reciboId} guardado. Recibo PDF descargado; disponible también en Ver abonos.`)
    } catch (e) {
      console.error('Abono guardado; no se pudo descargar el recibo:', e)
      setMensajeRegistro(`Abono AB-${reciboId} guardado correctamente. No se pudo descargar el PDF; recupéralo desde «Ver abonos». NO registres otro abono.`)
    }
    try { await cargarVentasCredito(clienteId) } finally { setLoadingPago(false) }
  }

  async function generarPDF() {
    setGenerando(true)

    try {
      const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
      })

      const logo = await fetchLogoDataUrl()
      if (logo) doc.addImage(logo, 'PNG', 80, 8, 50, 18)

      doc.setFont('helvetica', 'bold')
      doc.setFontSize(14)
      doc.text('Deudas por Venta', 14, 35)

      doc.setFont('helvetica', 'normal')
      doc.setFontSize(10)
      doc.text(`Cliente: ${cliente.nombre || `Cliente #${clienteId}`}`, 14, 41)
      doc.text(`NIT: ${cliente.nit || '—'}`, 14, 46)
      doc.text(`Ventas del: ${fechaDesde || 'Inicio'} al ${fechaHasta || 'sin límite'}`, 14, 51)

      autoTable(doc, {
        startY: 57,
        head: [['Resumen', 'Valor']],
        body: [
          ['Crédito de ventas en rango con saldo', formatoQ(totalesFiltro.tCred)],
          ['Abonado a esas ventas', formatoQ(totalesFiltro.tAbo)],
          ['Saldo pendiente ACTUAL del rango', formatoQ(totalesFiltro.tSal)],
        ],
        theme: 'grid',
        styles: {
          fontSize: 9,
          cellPadding: 2,
        },
        headStyles: {
          fillColor: [220, 225, 232],
          textColor: [0, 0, 0],
          fontStyle: 'bold',
        },
        columnStyles: {
          1: { halign: 'right' },
        },
      })

      const y = ((doc as any).lastAutoTable?.finalY || 70) + 6

      autoTable(doc, {
        startY: y,
        head: [['Venta', 'Fecha', 'Crédito', 'Abonado', 'Saldo']],
        body: ventasFiltradas.map((v) => [
          `#${v.venta_id}`,
          v.fecha,
          formatoQ(v.credito),
          formatoQ(v.abonado),
          formatoQ(v.saldo),
        ]),
        theme: 'grid',
        styles: {
          fontSize: 9,
          cellPadding: 2,
        },
        headStyles: {
          fillColor: [220, 225, 232],
          textColor: [0, 0, 0],
          fontStyle: 'bold',
        },
        columnStyles: {
          2: { halign: 'right' },
          3: { halign: 'right' },
          4: { halign: 'right' },
        },
        didDrawPage: () => {
          const pageWidth = doc.internal.pageSize.getWidth()
          const pageHeight = doc.internal.pageSize.getHeight()
          const page = doc.getCurrentPageInfo().pageNumber

          doc.setFontSize(8)
          doc.text('AGRO INDUSTRIAS RYB', 14, pageHeight - 8)
          doc.text(`Página ${page}`, pageWidth - 14, pageHeight - 8, {
            align: 'right',
          })
        },
      })

      doc.save(nombreArchivo(clienteId))
    } finally {
      setGenerando(false)
    }
  }

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex justify-center mb-4">
        <Image src="/logo.png" alt="Logo" width={180} height={72} />
      </div>

      <h1 className="text-2xl font-bold mb-1">📄 Deudas por Venta</h1>

      <p className="text-sm text-gray-600 mb-3">
        Cliente: <b>{cliente.nombre || `Cliente #${clienteId || '—'}`}</b>
        {cliente.nit ? ` · NIT: ${cliente.nit}` : ''}
      </p>

      <div className="mb-4 flex items-center gap-3">
        <Link
          href="/ventas/saldos"
          className="bg-slate-700 hover:bg-slate-800 text-white px-4 py-2 rounded text-sm"
        >
          ⬅ Volver a Saldos
        </Link>

        <button
          onClick={generarPDF}
          className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded text-sm disabled:opacity-60"
          disabled={generando || ventasFiltradas.length === 0}
        >
          {generando ? 'Generando…' : '📄 Reporte PDF'}
        </button>
      </div>

      <div className="border rounded p-4 bg-white mb-4 text-sm">
        <div className="font-semibold mb-2">Consultar deuda según fecha de venta</div>
        <div className="flex flex-wrap gap-3 items-end">
          <label className="text-xs font-semibold">Desde
            <input type="date" className="block border rounded p-2 mt-1"
              value={fechaDesde} onChange={(e) => setFechaDesde(e.target.value)} />
          </label>
          <label className="text-xs font-semibold">Hasta
            <input type="date" className="block border rounded p-2 mt-1"
              value={fechaHasta} onChange={(e) => setFechaHasta(e.target.value)} />
          </label>
          <button className="bg-slate-600 text-white rounded px-3 py-2 text-xs"
            onClick={() => {setFechaDesde('');setFechaHasta('')}}>Todo el historial</button>
          <button className="bg-sky-700 text-white rounded px-3 py-2 text-xs"
            onClick={() => {
              const d=new Date(), y=d.getFullYear(), m=String(d.getMonth()+1).padStart(2,'0')
              setFechaDesde(`${y}-${m}-01`);setFechaHasta(`${y}-${m}-${String(d.getDate()).padStart(2,'0')}`)
            }}>Mes actual</button>
        </div>
        {fechaDesde && fechaHasta && fechaDesde > fechaHasta &&
          <p className="mt-2 text-red-700">La fecha inicial es posterior a la fecha final.</p>}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-3">
          <div className="border p-2 rounded">Ventas pendientes en rango<br/><b>{ventasFiltradas.length}</b></div>
          <div className="border p-2 rounded">Crédito<br/><b>{formatoQ(totalesFiltro.tCred)}</b></div>
          <div className="border p-2 rounded">Abonado<br/><b>{formatoQ(totalesFiltro.tAbo)}</b></div>
          <div className="border p-2 rounded">Saldo actual del rango<br/><b>{formatoQ(totalesFiltro.tSal)}</b></div>
        </div>
        <p className="text-xs text-gray-600 mt-2">El rango selecciona ventas por su fecha. El saldo es el <b>pendiente actual</b> de esas ventas, no el saldo histórico a una fecha pasada. Los abonos generales conservan su distribución sobre todo el historial.</p>
      </div>

      <div className="border rounded p-4 bg-white mb-4">
        <div className="font-semibold mb-3">➕ Registrar pago</div>

        <div className="grid md:grid-cols-4 gap-3 text-sm">
          <div className="md:col-span-2">
            <div className="text-xs font-semibold mb-1">Modo</div>

            <label className="mr-4">
              <input
                type="radio"
                checked={pago.modo === 'auto'}
                onChange={() => setPago((p) => ({ ...p, modo: 'auto' }))}
              />{' '}
              Automático (deuda más antigua primero)
            </label>

            <label>
              <input
                type="radio"
                checked={pago.modo === 'venta'}
                onChange={() => setPago((p) => ({ ...p, modo: 'venta' }))}
              />{' '}
              Sólo una venta
            </label>
          </div>

          <div>
            <div className="text-xs font-semibold mb-1">Fecha</div>
            <input
              type="date"
              className="border p-2 w-full"
              value={pago.fecha}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPago((p) => ({ ...p, fecha: e.target.value }))}
            />
          </div>

          <div>
            <div className="text-xs font-semibold mb-1">Método</div>
            <select
              className="border p-2 w-full"
              value={pago.metodo_pago_id}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setPago((p) => ({ ...p, metodo_pago_id: e.target.value }))}
            >
              <option value="">— Selecciona —</option>
              {metodos.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.metodo}
                </option>
              ))}
            </select>
          </div>

          {pago.modo === 'venta' && (
            <div className="md:col-span-2">
              <div className="text-xs font-semibold mb-1">Venta</div>
              <select
                className="border p-2 w-full"
                value={pago.venta_id}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setPago((p) => ({ ...p, venta_id: e.target.value }))}
              >
                <option value="">— Selecciona una venta —</option>
                {ventasFiltradas.map((v) => (
                  <option key={v.venta_id} value={v.venta_id}>
                    #{v.venta_id} | {v.fecha} | saldo {formatoQ(v.saldo)}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <div className="text-xs font-semibold mb-1">Monto</div>
            <input
              className="border p-2 w-full"
              value={pago.monto}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPago((p) => ({ ...p, monto: e.target.value }))}
              inputMode="decimal"
              placeholder="0.00"
            />
          </div>

          <div className="md:col-span-2">
            <div className="text-xs font-semibold mb-1">Documento</div>
            <input
              className="border p-2 w-full"
              value={pago.documento}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPago((p) => ({ ...p, documento: e.target.value }))}
            />
          </div>

          <div className="md:col-span-4">
            <div className="text-xs font-semibold mb-1">Observaciones</div>
            <input
              className="border p-2 w-full"
              value={pago.observaciones}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPago((p) => ({ ...p, observaciones: e.target.value }))}
            />
          </div>
        </div>

        <p className="text-xs text-gray-600 mt-3">Un abono automático se aplica siempre a las deudas más antiguas de <b>todo el cliente</b>, incluso cuando hay un rango de fechas en la consulta. Para abonar a una venta concreta, selecciona «Sólo una venta».</p>
        {mensajeRegistro && <div className="mt-3 border rounded p-2 bg-emerald-50 text-emerald-900 text-sm" role="status">{mensajeRegistro}
          <Link className="underline ml-2" href={`/ventas/saldos/abonos?cliente_id=${clienteId}&nombre=${encodeURIComponent(cliente.nombre)}`}>Ver abonos y recibos</Link>
        </div>}
        <div className="mt-3">
          <button
            disabled={loadingPago || loading}
            onClick={registrarPago}
            className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white px-4 py-2 rounded text-sm"
          >
            {loadingPago ? 'Guardando…' : '💾 Registrar pago'}
          </button>
        </div>

        <div className="mt-4 border rounded p-3 bg-gray-50 text-sm">
          <div>Crédito de las ventas que siguen pendientes: {formatoQ(totales.tCred)}</div>
          <div>Abonado a esas ventas: {formatoQ(totales.tAbo)}</div>
          <div>Saldo pendiente: {formatoQ(totales.tSal)}</div>
          {ventas.some((v) => v.requiereRevision) && (
            <div className="mt-2 text-amber-900 font-semibold">
              Se detectaron abonos superiores al crédito pendiente. Revisa los movimientos correspondientes.
            </div>
          )}
          <div className="mt-2 pt-2 border-t text-base">
            <b>Saldo pendiente actual: {formatoQ(totales.tSal)}</b>
          </div>
        </div>
      </div>

      <div className="border rounded bg-white overflow-auto mb-4">
        <table className="w-full text-sm">
          <thead className="bg-gray-200">
            <tr>
              <th className="p-2 text-left">Venta</th>
              <th className="p-2 text-left">Fecha</th>
              <th className="p-2 text-right">Crédito</th>
              <th className="p-2 text-right">Abonado</th>
              <th className="p-2 text-right">Saldo</th>
            </tr>
          </thead>

          <tbody>
            {loading ? (
              <tr>
                <td className="p-4 text-gray-500" colSpan={5}>
                  Cargando…
                </td>
              </tr>
            ) : ventasFiltradas.length === 0 ? (
              <tr>
                <td className="p-4 text-gray-500" colSpan={5}>
                  Este cliente no tiene ventas con saldo pendiente.
                </td>
              </tr>
            ) : (
              ventasFiltradas.map((v) => (
                <tr key={v.venta_id} className="border-t">
                  <td className="p-2">
                    #{v.venta_id}
                    {v.requiereRevision && <div className="text-amber-800 font-semibold text-xs">REVISAR SALDO</div>}
                  </td>
                  <td className="p-2">{v.fecha}</td>
                  <td className="p-2 text-right">{formatoQ(v.credito)}</td>
                  <td className="p-2 text-right">{formatoQ(v.abonado)}</td>
                  <td className="p-2 text-right font-semibold">{formatoQ(v.saldo)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {ventasFiltradas.length > 0 && (
        <div className="space-y-4">
          {ventasFiltradas.map((v) => (
            <div key={`det-${v.venta_id}`} className="border rounded bg-gray-50 p-3">
              <h3 className="font-semibold mb-2 text-sm">Detalles de la venta #{v.venta_id}</h3>

              <div className="overflow-auto">
                <table className="w-full text-xs border bg-white">
                  <thead className="bg-gray-100">
                    <tr>
                      <th className="p-2 text-left">Producto</th>
                      <th className="p-2 text-left">Concepto</th>
                      <th className="p-2 text-right">Cant.</th>
                      <th className="p-2 text-right">P. Unit</th>
                      <th className="p-2 text-right">Importe</th>
                      <th className="p-2 text-left">Pago</th>
                      <th className="p-2 text-left">Doc.</th>
                    </tr>
                  </thead>

                  <tbody>
                    {(detalles[v.venta_id] || []).map((d) => {
                      const prod = d.productos
                      const fp = d.forma_pago

                      return (
                        <tr key={d.id} className="border-t">
                          <td className="p-2">
                            {prod?.nombre ? (
                              <>
                                <div className="font-medium inline-flex items-center">
                                  {prod.nombre}
                                  {prod.control_inventario ? (
                                    <span className="ml-2 text-[10px] bg-emerald-600 text-white px-1.5 py-0.5 rounded">
                                      inv
                                    </span>
                                  ) : null}
                                </div>

                                <div className="text-[11px] text-gray-600">
                                  {(prod.sku ? `SKU: ${prod.sku}` : '') +
                                    (prod.sku && prod.unidad ? ' · ' : '') +
                                    (prod.unidad ? `Unidad: ${prod.unidad}` : '')}
                                </div>
                              </>
                            ) : (
                              <span className="text-gray-400">—</span>
                            )}
                          </td>

                          <td className="p-2">{d.concepto || '—'}</td>
                          <td className="p-2 text-right">{toNum(d.cantidad)}</td>
                          <td className="p-2 text-right">{formatoQ(d.precio_unitario)}</td>
                          <td className="p-2 text-right">{formatoQ(d.importe)}</td>
                          <td className="p-2">{fp?.metodo || '—'}</td>
                          <td className="p-2">{d.documento || '—'}</td>
                        </tr>
                      )
                    })}

                    {(!detalles[v.venta_id] || detalles[v.venta_id].length === 0) && (
                      <tr>
                        <td className="p-2 text-center text-gray-500" colSpan={7}>
                          No hay renglones de detalle para esta venta.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default function VistaDeudasClientePage() {
  return (
    <Suspense fallback={<div className="p-6 max-w-6xl mx-auto text-sm text-gray-600">Cargando…</div>}>
      <VistaDeudasClienteInner />
    </Suspense>
  )
}
