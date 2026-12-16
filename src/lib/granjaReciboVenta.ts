'use client'

import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { supabase } from '@/lib/supabaseClient'

type VentaReciboGranja = {
  id: number
  fecha: string
  cliente_id: number
  ubicacion_id: number
  cantidad: number
  peso_total_lb: number
  precio_por_libra: number
  total: number
  pagado: number
  deuda: number
  observaciones: string | null
  multi_id: string | null
  multi_folio: number | null
  clientes?: { nombre?: string; nit?: string } | null
  granja_ubicaciones?: { codigo?: string; nombre?: string } | null
  granja_lotes?: { codigo?: string } | null
}

const numero = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const redondear = (n: number) => Math.round(n * 100) / 100
const dinero = (n: number) => `Q${redondear(n).toFixed(2)}`
const cantidad = (n: number) => redondear(n).toFixed(2)

const sinMarcaMulti = (obs: string | null | undefined) =>
  String(obs || '')
    .replace(/\s*\|?\s*MULTI:[a-zA-Z0-9_-]+\s*\(\d+\/\d+\)/g, '')
    .replace(/\s*\|?\s*MULTI:[a-zA-Z0-9_-]+/g, '')
    .trim()

async function logoDataUrl(): Promise<string | null> {
  try {
    const res = await fetch('/logo.png')
    if (!res.ok) return null
    const blob = await res.blob()
    return await new Promise<string | null>((resolve) => {
      const lector = new FileReader()
      lector.onload = () => resolve(String(lector.result || ''))
      lector.onerror = () => resolve(null)
      lector.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

const ultimaTablaY = (doc: jsPDF, respaldo: number) =>
  (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? respaldo

/**
 * Descarga el recibo de una venta RECIEN guardada, recuperando los datos
 * persistidos. Solo agrupa filas con el UUID multitramo exacto y comprueba
 * los IDs que el guardado confirmó; nunca usa una heurística de fecha/cliente.
 *
 * La función no crea, modifica ni elimina información en Supabase.
 */
export async function descargarReciboVentaGranjaCreada(
  multiId: string,
  multiFolio: number,
  idsGuardados: number[]
): Promise<void> {
  if (!multiId || !Number.isSafeInteger(multiFolio) || multiFolio <= 0 ||
      idsGuardados.length === 0 || new Set(idsGuardados).size !== idsGuardados.length) {
    throw new Error('Falta información verificable de la venta para imprimir el recibo.')
  }

  const { data, error } = await supabase
    .from('granja_ventas_cerdos')
    .select(`
      id, fecha, cliente_id, ubicacion_id, cantidad,
      peso_total_lb, precio_por_libra, total, pagado, deuda,
      observaciones, multi_id, multi_folio,
      clientes ( nombre, nit ),
      granja_ubicaciones ( codigo, nombre ),
      granja_lotes ( codigo )
    `)
    .eq('multi_id', multiId)
    .order('id', { ascending: true })

  if (error) throw new Error(`No se pudo consultar el recibo: ${error.message}`)

  const filas = ((data || []) as unknown as VentaReciboGranja[])
  const esperados = new Set(idsGuardados)
  const base = filas[0]

  if (!base || filas.length !== esperados.size || filas.some((r) =>
    !esperados.has(r.id) || r.multi_id !== multiId ||
    numero(r.multi_folio) !== multiFolio ||
    r.cliente_id !== base.cliente_id || r.fecha !== base.fecha
  )) {
    throw new Error('No coinciden los tramos guardados con los del recibo. No se imprimió un grupo incompleto.')
  }

  filas.sort((a, b) => {
    const uA = a.granja_ubicaciones?.codigo || ''
    const uB = b.granja_ubicaciones?.codigo || ''
    return uA.localeCompare(uB, 'es', { numeric: true, sensitivity: 'base' }) || a.id - b.id
  })

  const totalCerdos = filas.reduce((s, v) => s + numero(v.cantidad), 0)
  const peso = filas.reduce((s, v) => s + numero(v.peso_total_lb), 0)
  const total = filas.reduce((s, v) => s + numero(v.total), 0)
  const pagado = filas.reduce((s, v) => s + numero(v.pagado), 0)
  const deuda = filas.reduce((s, v) => s + numero(v.deuda), 0)
  const reciboNo = `MT${String(multiFolio).padStart(3, '0')}`

  // Mismo diseño del recibo individual del reporte de Ventas de Granja.
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const logo = await logoDataUrl()
  if (logo) doc.addImage(logo, 'PNG', 14, 10, 35, 14)

  doc.setFontSize(14)
  doc.text('RECIBO DE VENTA', 105, 16, { align: 'center' })

  doc.setFontSize(10)
  doc.text(`No. Recibo: ${reciboNo}`, 150, 12)
  doc.text(`Fecha: ${base.fecha}`, 150, 17)
  doc.text(`ID origen: ${base.id}`, 150, 22)

  autoTable(doc, {
    startY: 28,
    head: [['Cliente', 'NIT', 'Tipo', 'Referencia']],
    body: [[
      base.clientes?.nombre || '—',
      base.clientes?.nit || '—',
      filas.length > 1 ? 'Multi-tramo' : 'Normal',
      reciboNo,
    ]],
    styles: { fontSize: 9 },
  })

  autoTable(doc, {
    startY: ultimaTablaY(doc, 40) + 4,
    head: [['ID venta', 'Ubicación', 'Lote', 'Cant.', 'Peso(lb)', 'Q/lb', 'Subtotal (Q)']],
    body: filas.map((v) => [
      String(v.id),
      v.granja_ubicaciones?.codigo || `#${v.ubicacion_id}`,
      v.granja_lotes?.codigo || '—',
      String(numero(v.cantidad)),
      cantidad(numero(v.peso_total_lb)),
      cantidad(numero(v.precio_por_libra)),
      dinero(numero(v.total)),
    ]),
    styles: { fontSize: 8.5 },
    columnStyles: {
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
  })

  autoTable(doc, {
    startY: ultimaTablaY(doc, 75) + 6,
    head: [['Totales', 'Valor']],
    body: [
      ['Cantidad total', String(totalCerdos)],
      ['Peso total (lb)', cantidad(peso)],
      ['Total (Q)', dinero(total)],
      ['Pagado (Q)', dinero(pagado)],
      ['Deuda (Q)', dinero(deuda)],
    ],
    styles: { fontSize: 9 },
    columnStyles: { 1: { halign: 'right' } },
  })

  const obs = sinMarcaMulti(base.observaciones)
  if (obs) {
    const yObs = ultimaTablaY(doc, 130) + 6
    doc.setFontSize(9)
    doc.text('Observaciones:', 14, yObs)
    doc.setFontSize(8)
    doc.text(doc.splitTextToSize(obs, 180), 14, yObs + 4)
  }

  doc.setFontSize(8)
  doc.text('Este recibo corresponde a una venta registrada en el sistema.', 14, 285)

  const ahora = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const marca = `${ahora.getFullYear()}${pad(ahora.getMonth() + 1)}${pad(ahora.getDate())}_${pad(ahora.getHours())}${pad(ahora.getMinutes())}${pad(ahora.getSeconds())}`
  doc.save(`recibo_venta_${reciboNo}_${marca}.pdf`)
}
