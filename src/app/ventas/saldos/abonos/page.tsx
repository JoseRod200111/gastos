'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { supabase } from '@/lib/supabaseClient'
import { descargarReciboAbono, leerReciboAbono, type DatosRecibo } from '@/lib/ventasRecibosAbono'

export const dynamic = 'force-dynamic'

type ClienteInfo = {
  nombre: string
  nit: string | null
}

type FormaPagoRel = {
  metodo: string | null
} | null

type VentaRel = {
  id: number
  fecha: string | null
  cantidad: number | null
} | null

type PagoRow = {
  id: number
  cliente_id: number
  venta_id: number | null
  fecha: string
  monto: number
  metodo_pago_id: number | null
  documento: string | null
  observaciones: string | null
  user_id: string | null
  created_at: string | null
  forma_pago?: FormaPagoRel
  ventas?: VentaRel
}

type ProfileRow = {
  id: string
  email: string | null
}

const toNum = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

const formatoQ = (n: number | null | undefined) => `Q${round2(toNum(n)).toFixed(2)}`

const PAGE_SIZE = 1000

async function fetchAllPagosCliente(clienteId: number) {
  const all: any[] = []
  let from = 0

  while (true) {
    const { data, error } = await supabase
      .from('pagos_venta')
      .select(
        `
        id,
        cliente_id,
        venta_id,
        fecha,
        monto,
        metodo_pago_id,
        documento,
        observaciones,
        user_id,
        created_at,
        forma_pago ( metodo ),
        ventas ( id, fecha, cantidad )
      `
      )
      .eq('cliente_id', clienteId)
      .order('created_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1)

    if (error) return { data: all, error }

    all.push(...((data || []) as any[]))
    if (!data || data.length < PAGE_SIZE) break
    from += PAGE_SIZE
  }

  return { data: all, error: null }
}


function asObj<T>(rel: unknown): T | null {
  if (rel == null) return null
  if (Array.isArray(rel)) return (rel[0] ?? null) as T | null
  return rel as T
}

function formatDate(value: string | null | undefined) {
  if (!value) return '—'
  return value.slice(0, 10)
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return '—'

  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value

  return d.toLocaleString('es-GT', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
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

  return `abonos_cliente_${clienteId}_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
    now.getDate()
  )}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.pdf`
}

function AbonosClienteInner() {
  const sp = useSearchParams()
  const clienteId = Number(sp.get('cliente_id') || 0)
  const nombreParam = sp.get('nombre') || ''

  const [cliente, setCliente] = useState<ClienteInfo>({
    nombre: nombreParam || '',
    nit: null,
  })

  const [pagos, setPagos] = useState<PagoRow[]>([])
  const [usuarios, setUsuarios] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)
  const [generando, setGenerando] = useState(false)
  const [descargandoRecibo, setDescargandoRecibo] = useState<number | null>(null)
  const [recibos, setRecibos] = useState<Array<{id:number,fecha:string,monto:number,saldo_antes:number,saldo_despues:number,documento:string|null}>>([])
  const [reciboPorPago, setReciboPorPago] = useState<Record<number, number>>({})

  const [filtros, setFiltros] = useState({
    desde: '',
    hasta: '',
    venta_id: '',
  })

  const pagosFiltrados = useMemo(() => {
    return pagos.filter((p) => {
      if (filtros.desde && p.fecha < filtros.desde) return false
      if (filtros.hasta && p.fecha > filtros.hasta) return false
      if (filtros.venta_id.trim()) {
        const filtroVenta = filtros.venta_id.trim().toLowerCase()

        // Si el pago está amarrado a una venta específica, filtra por esa venta.
        if (p.venta_id != null) return String(p.venta_id).includes(filtroVenta)

        // Los abonos generales no tienen venta_id. Se muestran también cuando se filtra por venta,
        // porque pueden ser pagos del cliente que todavía no fueron vinculados a una venta específica.
        return 'general'.includes(filtroVenta) || filtroVenta !== ''
      }

      return true
    })
  }, [pagos, filtros])

  const recibosVisibles = useMemo(() => recibos.filter(r =>
    (!filtros.desde || r.fecha >= filtros.desde) &&
    (!filtros.hasta || r.fecha <= filtros.hasta)
  ), [recibos, filtros.desde, filtros.hasta])

  const totalAbonado = useMemo(
    () => round2(pagosFiltrados.reduce((s, p) => s + toNum(p.monto), 0)),
    [pagosFiltrados]
  )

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

  const cargarPagos = useCallback(async (id: number) => {
    setLoading(true)

    try {
      const { data, error } = await fetchAllPagosCliente(id)

      if (error) {
        console.error('Error cargando abonos:', error)
        setPagos([])
        setUsuarios({})
        alert(`Error cargando abonos: ${error.message}`)
        return
      }

      const normalizados = ((data || []) as unknown as Record<string, unknown>[]).map((raw) => ({
        id: Number(raw.id),
        cliente_id: Number(raw.cliente_id),
        venta_id: raw.venta_id == null ? null : Number(raw.venta_id),
        fecha: String(raw.fecha || ''),
        monto: toNum(raw.monto),
        metodo_pago_id: raw.metodo_pago_id == null ? null : Number(raw.metodo_pago_id),
        documento: (raw.documento as string | null) ?? null,
        observaciones: (raw.observaciones as string | null) ?? null,
        user_id: (raw.user_id as string | null) ?? null,
        created_at: (raw.created_at as string | null) ?? null,
        forma_pago: asObj<FormaPagoRel>(raw.forma_pago),
        ventas: asObj<VentaRel>(raw.ventas),
      }))

      setPagos(normalizados)

      const userIds = Array.from(
        new Set(
          normalizados
            .map((p) => p.user_id)
            .filter((u): u is string => Boolean(u))
        )
      )

      if (userIds.length === 0) {
        setUsuarios({})
        return
      }

      const { data: profiles, error: profErr } = await supabase
        .from('profiles')
        .select('id, email')
        .in('id', userIds)

      if (profErr) {
        console.warn('No se pudo cargar profiles para usuarios:', profErr)
        setUsuarios({})
        return
      }

      const map: Record<string, string> = {}
      for (const p of (profiles || []) as ProfileRow[]) {
        map[p.id] = p.email || p.id
      }

      setUsuarios(map)
    } finally {
      setLoading(false)
    }
  }, [])

  const cargarRecibos = useCallback(async (id: number) => {
    const todos: Array<{id:number,fecha:string,monto:number,saldo_antes:number,saldo_despues:number,documento:string|null}> = []
    let pos = 0
    while (true) {
      const {data,error} = await supabase.from('ventas_abono_recibos')
        .select('id,fecha,monto,saldo_antes,saldo_despues,documento')
        .eq('cliente_id',id).order('id',{ascending:false}).range(pos,pos+PAGE_SIZE-1)
      if (error) { console.error('Recibos no disponibles:',error); setRecibos([]); setReciboPorPago({}); return }
      todos.push(...(data || []).map(r=>({id:Number(r.id),fecha:r.fecha,monto:Number(r.monto),
        saldo_antes:Number(r.saldo_antes),saldo_despues:Number(r.saldo_despues),documento:r.documento})))
      if (!data || data.length<PAGE_SIZE) break
      pos+=PAGE_SIZE
    }
    setRecibos(todos)
    const porPago: Record<number,number> = {}
    for(let n=0;n<todos.length;n+=300) {
      const ids=todos.slice(n,n+300).map(r=>r.id)
      let pos=0
      while(ids.length) {
        const {data,error}=await supabase.from('ventas_abono_recibo_detalles')
          .select('recibo_id,pago_id').in('recibo_id',ids)
          .order('id',{ascending:true}).range(pos,pos+PAGE_SIZE-1)
        if(error) {console.error('No se pudo vincular recibos:',error);break}
        for(const r of data || []) porPago[Number(r.pago_id)]=Number(r.recibo_id)
        if(!data || data.length<PAGE_SIZE) break
        pos+=PAGE_SIZE
      }
    }
    setReciboPorPago(porPago)
  },[])

  async function imprimirRecibo(pago: PagoRow, reciboId?: number) {
    setDescargandoRecibo(reciboId || -pago.id)
    try {
      if(reciboId) {
        const r=await leerReciboAbono(reciboId,cliente.nombre || `Cliente #${clienteId}`,cliente.nit)
        await descargarReciboAbono(r)
      } else {
        // Los pagos anteriores a esta mejora no guardan foto del saldo al momento del cobro.
        const r: DatosRecibo = {
          id:pago.id,cliente_id:clienteId,cliente_nombre:cliente.nombre || `Cliente #${clienteId}`,
          cliente_nit:cliente.nit,fecha:pago.fecha,monto:pago.monto,
          metodo:pago.forma_pago?.metodo || 'No indicado',documento:pago.documento,
          observaciones:pago.observaciones,registrado_en:pago.created_at,
          saldo_antes:null,saldo_despues:null,historico:true,
          aplicaciones:pago.venta_id==null?[]:[{venta_id:pago.venta_id,monto:pago.monto}],
        }
        await descargarReciboAbono(r)
      }
    } catch(e) {
      console.error('No se pudo generar el recibo:',e)
      alert(`No se pudo generar el recibo: ${e instanceof Error?e.message:String(e)}`)
    } finally {setDescargandoRecibo(null)}
  }

  useEffect(() => {
    if (!clienteId) return

    cargarCliente(clienteId)
    cargarPagos(clienteId)
    cargarRecibos(clienteId)
  }, [clienteId, cargarCliente, cargarPagos, cargarRecibos])

  function limpiarFiltros() {
    setFiltros({ desde: '', hasta: '', venta_id: '' })
  }

  async function generarPDF() {
    setGenerando(true)

    try {
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
      const logo = await fetchLogoDataUrl()
      const pageWidth = doc.internal.pageSize.getWidth()
      const pageHeight = doc.internal.pageSize.getHeight()

      if (logo) doc.addImage(logo, 'PNG', pageWidth / 2 - 22, 8, 44, 18)

      doc.setFont('helvetica', 'bold')
      doc.setFontSize(15)
      doc.text('Historial de abonos por cliente', 14, 35)

      doc.setFont('helvetica', 'normal')
      doc.setFontSize(9)
      doc.text(`Cliente: ${cliente.nombre || `Cliente #${clienteId}`}`, 14, 41)
      doc.text(`NIT: ${cliente.nit || '—'}`, 14, 46)
      doc.text(`Total abonado mostrado: ${formatoQ(totalAbonado)}`, 14, 51)

      autoTable(doc, {
        startY: 57,
        head: [[
          'ID',
          'Fecha pago',
          'Hora registro',
          'Venta',
          'Fecha venta',
          'Monto',
          'Método',
          'Documento',
          'Registró',
          'Observaciones',
        ]],
        body: pagosFiltrados.map((p) => [
          String(p.id),
          formatDate(p.fecha),
          formatDateTime(p.created_at),
          p.venta_id == null ? 'Abono general' : `#${p.venta_id}`,
          formatDate(p.ventas?.fecha),
          formatoQ(p.monto),
          p.forma_pago?.metodo || '—',
          p.documento || '—',
          p.user_id ? usuarios[p.user_id] || p.user_id : '—',
          p.observaciones || '—',
        ]),
        theme: 'grid',
        styles: { fontSize: 7, cellPadding: 1.4, overflow: 'linebreak' },
        headStyles: {
          fillColor: [31, 41, 55],
          textColor: 255,
          fontStyle: 'bold',
        },
        columnStyles: {
          0: { cellWidth: 12 },
          1: { cellWidth: 22 },
          2: { cellWidth: 32 },
          3: { cellWidth: 24 },
          4: { cellWidth: 22 },
          5: { cellWidth: 24, halign: 'right' },
          6: { cellWidth: 32 },
          7: { cellWidth: 32 },
          8: { cellWidth: 42 },
          9: { cellWidth: 42 },
        },
        didDrawPage: () => {
          const page = doc.getCurrentPageInfo().pageNumber
          doc.setFontSize(8)
          doc.text('AGRO INDUSTRIAS RYB', 14, pageHeight - 8)
          doc.text(`Página ${page}`, pageWidth - 14, pageHeight - 8, { align: 'right' })
        },
      })

      doc.save(nombreArchivo(clienteId))
    } finally {
      setGenerando(false)
    }
  }

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="flex justify-center mb-4">
        <Image src="/logo.png" alt="Logo" width={180} height={72} />
      </div>

      <h1 className="text-2xl font-bold mb-1">Historial de abonos</h1>
      <p className="text-sm text-gray-600 mb-4">
        Cliente: <b>{cliente.nombre || `Cliente #${clienteId || '—'}`}</b>
        {cliente.nit ? ` · NIT: ${cliente.nit}` : ''}
      </p>

      <div className="mb-4 flex flex-wrap gap-3 items-center">
        <Link
          href="/ventas/saldos"
          className="bg-slate-700 hover:bg-slate-800 text-white px-4 py-2 rounded text-sm"
        >
          ← Volver a Saldos
        </Link>

        <button
          onClick={() => cargarPagos(clienteId)}
          disabled={loading || !clienteId}
          className="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-4 py-2 rounded text-sm"
        >
          {loading ? 'Cargando…' : 'Recargar'}
        </button>

        <button
          onClick={generarPDF}
          disabled={generando || pagosFiltrados.length === 0}
          className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white px-4 py-2 rounded text-sm"
        >
          {generando ? 'Generando…' : 'Reporte PDF'}
        </button>
      </div>

      <div className="border rounded p-4 bg-white mb-4 text-sm">
        <div className="font-semibold mb-2">Recibos de abonos registrados con el nuevo sistema</div>
        <p className="text-xs text-gray-600 mb-2">Un mismo abono puede haberse distribuido entre varias ventas; se emite un solo recibo con su folio y desglose.</p>
        {recibosVisibles.length === 0 ? (
          <div className="text-gray-500 text-xs">Aún no hay comprobantes nuevos. Los abonos históricos siguen en la tabla inferior y también tienen opción de PDF.</div>
        ) : (
          <div className="max-h-48 overflow-auto space-y-2">
            {recibosVisibles.map(r=>(
              <div key={r.id} className="border rounded p-2 flex flex-wrap items-center justify-between gap-2">
                <div><b>AB-{r.id}</b> · {r.fecha} · <b>{formatoQ(r.monto)}</b>
                  <span className="text-gray-600"> · Saldo posterior: {formatoQ(r.saldo_despues)}</span></div>
                <button disabled={descargandoRecibo!==null} className="bg-emerald-700 text-white rounded px-3 py-1 text-xs disabled:opacity-60"
                  onClick={() => imprimirRecibo({id:0,cliente_id:clienteId,fecha:r.fecha,monto:r.monto,venta_id:null,
                    metodo_pago_id:null,documento:r.documento,observaciones:null,user_id:null,created_at:null},r.id)}>
                  {descargandoRecibo===r.id?'Preparando…':'Recibo PDF / imprimir'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="border rounded p-4 bg-white mb-4">
        <div className="font-semibold mb-3">Filtros</div>

        <div className="grid md:grid-cols-4 gap-3 text-sm">
          <div>
            <div className="text-xs font-semibold mb-1">Desde</div>
            <input
              type="date"
              className="border p-2 w-full"
              value={filtros.desde}
              onChange={(e) => setFiltros((p) => ({ ...p, desde: e.target.value }))}
            />
          </div>

          <div>
            <div className="text-xs font-semibold mb-1">Hasta</div>
            <input
              type="date"
              className="border p-2 w-full"
              value={filtros.hasta}
              onChange={(e) => setFiltros((p) => ({ ...p, hasta: e.target.value }))}
            />
          </div>

          <div>
            <div className="text-xs font-semibold mb-1">Venta</div>
            <input
              className="border p-2 w-full"
              value={filtros.venta_id}
              onChange={(e) => setFiltros((p) => ({ ...p, venta_id: e.target.value }))}
              placeholder="ID"
            />
          </div>

          <div className="flex items-end">
            <button
              onClick={limpiarFiltros}
              className="bg-gray-600 hover:bg-gray-700 text-white px-4 py-2 rounded text-sm"
            >
              Limpiar
            </button>
          </div>
        </div>
      </div>

      <div className="grid md:grid-cols-3 gap-3 mb-4">
        <div className="border rounded p-3 bg-white">
          <div className="text-xs text-gray-500">Abonos mostrados</div>
          <div className="text-lg font-semibold">{pagosFiltrados.length}</div>
        </div>

        <div className="border rounded p-3 bg-white">
          <div className="text-xs text-gray-500">Total abonado mostrado</div>
          <div className="text-lg font-semibold text-emerald-700">{formatoQ(totalAbonado)}</div>
        </div>

        <div className="border rounded p-3 bg-white">
          <div className="text-xs text-gray-500">Cliente</div>
          <div className="text-lg font-semibold">{cliente.nombre || '—'}</div>
        </div>
      </div>

      {filtros.venta_id.trim() && pagosFiltrados.some((p) => p.venta_id == null) && (
        <div className="border rounded p-3 bg-yellow-50 text-yellow-900 text-sm mb-4">
          También se muestran abonos generales del cliente porque no tienen venta específica asignada.
          Si uno de esos abonos corresponde a la venta filtrada, debe vincularse a esa venta para que el reporte individual lo tome como pagado.
        </div>
      )}

      <div className="border rounded bg-white overflow-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-200">
            <tr>
              <th className="p-2 text-left">ID</th>
              <th className="p-2 text-left">Fecha pago</th>
              <th className="p-2 text-left">Hora registro</th>
              <th className="p-2 text-left">Venta</th>
              <th className="p-2 text-left">Fecha venta</th>
              <th className="p-2 text-right">Monto</th>
              <th className="p-2 text-left">Método</th>
              <th className="p-2 text-left">Documento</th>
              <th className="p-2 text-left">Registró</th>
              <th className="p-2 text-left">Observaciones</th>
              <th className="p-2 text-left">Recibo</th>
            </tr>
          </thead>

          <tbody>
            {loading ? (
              <tr>
                <td className="p-4 text-gray-500" colSpan={11}>
                  Cargando abonos…
                </td>
              </tr>
            ) : pagosFiltrados.length === 0 ? (
              <tr>
                <td className="p-4 text-gray-500" colSpan={11}>
                  No hay abonos para este cliente con los filtros seleccionados.
                </td>
              </tr>
            ) : (
              pagosFiltrados.map((p) => (
                <tr key={p.id} className="border-t">
                  <td className="p-2">{p.id}</td>
                  <td className="p-2">{formatDate(p.fecha)}</td>
                  <td className="p-2">{formatDateTime(p.created_at)}</td>
                  <td className="p-2">
                    {p.venta_id == null ? 'Abono general' : `#${p.venta_id}`}
                  </td>
                  <td className="p-2">{formatDate(p.ventas?.fecha)}</td>
                  <td className="p-2 text-right font-semibold text-emerald-700">
                    {formatoQ(p.monto)}
                  </td>
                  <td className="p-2">{p.forma_pago?.metodo || '—'}</td>
                  <td className="p-2">{p.documento || '—'}</td>
                  <td className="p-2">{p.user_id ? usuarios[p.user_id] || p.user_id : '—'}</td>
                  <td className="p-2">{p.observaciones || '—'}</td>
                  <td className="p-2">
                    <button className="bg-emerald-700 text-white rounded px-2 py-1 text-xs whitespace-nowrap disabled:opacity-60"
                      disabled={descargandoRecibo!==null}
                      onClick={() => imprimirRecibo(p,reciboPorPago[p.id])}>
                      {descargandoRecibo === (reciboPorPago[p.id] || -p.id) ? 'Preparando…' :
                        reciboPorPago[p.id] ? `PDF AB-${reciboPorPago[p.id]}` : 'PDF histórico'}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default function AbonosClientePage() {
  return (
    <Suspense fallback={<div className="p-6">Cargando…</div>}>
      <AbonosClienteInner />
    </Suspense>
  )
}
