import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { supabase } from '@/lib/supabaseClient'

export type AplicacionRecibo = {
  venta_id: number
  monto: number
  saldo_venta_antes?: number | null
  saldo_venta_despues?: number | null
}

export type DatosRecibo = {
  id: number
  cliente_id: number
  cliente_nombre: string
  cliente_nit: string | null
  fecha: string
  monto: number
  metodo: string
  documento: string | null
  observaciones: string | null
  registrado_en?: string | null
  saldo_antes: number | null
  saldo_despues: number | null
  aplicaciones: AplicacionRecibo[]
  historico?: boolean
}

const moneda = (n: number) => `Q${Number(n || 0).toFixed(2)}`

function letrasMenores1000(n: number): string {
  const u = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez',
    'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve',
    'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco',
    'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve']
  const dec = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa']
  const cent = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos',
    'seiscientos', 'setecientos', 'ochocientos', 'novecientos']
  if (n < 30) return u[n]
  if (n < 100) return dec[Math.floor(n / 10)] + (n % 10 ? ` y ${u[n % 10]}` : '')
  if (n === 100) return 'cien'
  return cent[Math.floor(n / 100)] + (n % 100 ? ` ${letrasMenores1000(n % 100)}` : '')
}

function numeroALetras(n: number): string {
  const x = Math.floor(Math.abs(n))
  if (x < 1000) return letrasMenores1000(x)
  if (x < 1000000) {
    const miles = Math.floor(x / 1000)
    return `${miles === 1 ? 'mil' : `${numeroALetras(miles)} mil`}${x % 1000 ? ` ${letrasMenores1000(x % 1000)}` : ''}`
  }
  if (x < 1000000000) {
    const millones = Math.floor(x / 1000000)
    return `${millones === 1 ? 'un millón' : `${numeroALetras(millones)} millones`}${x % 1000000 ? ` ${numeroALetras(x % 1000000)}` : ''}`
  }
  return String(x)
}

function dineroEnLetras(n: number) {
  const quetzales = Math.floor(Math.round(n * 100) / 100)
  const centavos = Math.round(n * 100) % 100
  return `${numeroALetras(quetzales)} quetzales con ${String(centavos).padStart(2, '0')}/100`
}

async function logoData(): Promise<string | null> {
  try {
    const res = await fetch('/logo.png')
    if (!res.ok) return null
    const blob = await res.blob()
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

/** Obtiene el comprobante persistido en Supabase: los saldos son snapshots del guardado. */
export async function leerReciboAbono(reciboId: number, clienteNombre: string, clienteNit: string | null): Promise<DatosRecibo> {
  const { data: cab, error } = await supabase.from('ventas_abono_recibos')
    .select('id,cliente_id,fecha,monto,saldo_antes,saldo_despues,documento,observaciones,registrado_en,metodo_pago_id')
    .eq('id', reciboId).single()
  if (error || !cab) throw new Error(`No se pudo consultar el comprobante #${reciboId}: ${error?.message || 'No encontrado'}`)

  const { data: detalles, error: detErr } = await supabase.from('ventas_abono_recibo_detalles')
    .select('venta_id,monto,saldo_venta_antes,saldo_venta_despues')
    .eq('recibo_id', reciboId).order('id', { ascending: true })
  if (detErr) throw new Error(`No se pudo consultar el detalle del comprobante: ${detErr.message}`)

  const { data: metodo, error: mErr } = await supabase.from('forma_pago')
    .select('metodo').eq('id', cab.metodo_pago_id).single()
  if (mErr) throw new Error(`No se pudo verificar el método de pago: ${mErr.message}`)

  return {
    id: Number(cab.id), cliente_id: Number(cab.cliente_id), cliente_nombre: clienteNombre,
    cliente_nit: clienteNit, fecha: String(cab.fecha), monto: Number(cab.monto),
    metodo: String(metodo?.metodo || 'No indicado'), documento: cab.documento,
    observaciones: cab.observaciones, registrado_en: cab.registrado_en,
    saldo_antes: Number(cab.saldo_antes), saldo_despues: Number(cab.saldo_despues),
    aplicaciones: (detalles || []).map((d) => ({
      venta_id: Number(d.venta_id), monto: Number(d.monto),
      saldo_venta_antes: Number(d.saldo_venta_antes),
      saldo_venta_despues: Number(d.saldo_venta_despues),
    })),
  }
}

/** Recibo A5 imprimible, inspirado en el formulario físico. No es factura fiscal. */
export async function descargarReciboAbono(r: DatosRecibo) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' })
  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  const x = 12
  const right = W - 12
  const logo = await logoData()
  if (logo) doc.addImage(logo, 'PNG', W / 2 - 19, 8, 38, 15)
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12)
  doc.text('AGROINDUSTRIAS RyB, S.A.', W / 2, logo ? 28 : 16, { align: 'center' })
  doc.setFontSize(11)
  doc.text(r.historico ? 'COMPROBANTE DE ABONO HISTÓRICO' : 'RECIBO DE ABONO / PAGO', W / 2, logo ? 35 : 24, { align: 'center' })
  const first = logo ? 43 : 33
  doc.setDrawColor(95, 95, 95)
  doc.line(x, first + 2, right, first + 2)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9)
  doc.text(`Recibo: ${r.historico ? 'PV' : 'AB'}-${r.id}`, x, first + 9)
  doc.text(`Fecha: ${r.fecha}`, right, first + 9, { align: 'right' })
  let y = first + 17
  doc.setFont('helvetica', 'bold'); doc.text('Nombre del cliente:', x, y)
  doc.setFont('helvetica', 'normal')
  const nombreLineas = doc.splitTextToSize(r.cliente_nombre || `Cliente #${r.cliente_id}`, W - 57)
  doc.text(nombreLineas, 54, y)
  y += Math.max(8, nombreLineas.length * 5)
  doc.text(`NIT: ${r.cliente_nit || 'No indicado'}`, x, y)
  y += 10
  // Mostrar únicamente importes comprobables. Los pagos antiguos no tienen
  // necesariamente saldos históricos registrados, así que se omiten esas filas.
  const lineasResumen: Array<[string, string]> = []
  if (r.saldo_antes != null) {
    lineasResumen.push(['Total pendiente antes del abono:', moneda(r.saldo_antes)])
  }
  lineasResumen.push(['Abono recibido:', moneda(r.monto)])
  if (r.saldo_despues != null) {
    lineasResumen.push(['Saldo pendiente después:', moneda(r.saldo_despues)])
  }
  doc.setFillColor(245, 246, 248)
  doc.rect(x, y - 6, right - x, 8 * lineasResumen.length + 3, 'F')
  doc.setFontSize(9)
  const linea = (label: string, valor: string, yy: number) => {
    doc.setFont('helvetica', 'normal'); doc.text(label, x + 4, yy)
    doc.setFont('helvetica', 'bold'); doc.text(valor, right - 4, yy, { align: 'right' })
  }
  lineasResumen.forEach(([label, valor], i) => linea(label, valor, y + i * 8))
  y += 8 * lineasResumen.length + 7
  doc.setFontSize(8.5); doc.setFont('helvetica', 'bold')
  doc.text('Cantidad recibida en letras:', x, y)
  y += 5; doc.setFont('helvetica', 'normal')
  const letras = doc.splitTextToSize(dineroEnLetras(r.monto).replace(/^./, (c) => c.toUpperCase()), W - 26)
  doc.text(letras, x, y)
  y += Math.max(8, letras.length * 4.5) + 3
  doc.setFont('helvetica', 'bold'); doc.text('Concepto / descripción:', x, y)
  doc.setFont('helvetica', 'normal'); y += 5
  const concepto = r.aplicaciones.length > 3
    ? `Abono aplicado a ${r.aplicaciones.length} ventas. Se incluye detalle de distribución al final.`
    : r.aplicaciones.length
    ? `Abono aplicado a ${r.aplicaciones.map((a) => `venta #${a.venta_id} (${moneda(a.monto)})`).join(', ')}`
    : (r.observaciones || 'Abono de cliente')
  const conceptos = doc.splitTextToSize(concepto, W - 25)
  doc.text(conceptos, x, y)
  y += Math.max(8, conceptos.length * 4.5) + 4
  doc.setFontSize(8.5)
  doc.text(`Forma de pago: ${r.metodo}`, x, y)
  y += 5
  const documento = doc.splitTextToSize(`Documento: ${r.documento || 'No indicado'}`, W - 24)
  doc.text(documento, x, y)
  y += Math.max(6, documento.length * 4.2) + 1
  if (r.observaciones && r.aplicaciones.length) {
    const obs = doc.splitTextToSize(`Observaciones: ${r.observaciones}`, W - 24)
    doc.text(obs, x, y); y += Math.max(5, obs.length * 4.2)
  }
  const firmas = Math.max(y + 16, H - 35)
  if (firmas < H - 14) {
    doc.line(x + 4, firmas, x + 58, firmas)
    doc.line(right - 58, firmas, right - 4, firmas)
    doc.setFontSize(8)
    doc.text('Recibido por', x + 31, firmas + 5, { align: 'center' })
    doc.text('Firma del cliente', right - 31, firmas + 5, { align: 'center' })
  }
  doc.setFontSize(7); doc.setTextColor(100, 100, 100)
  doc.text('Comprobante de abono. No sustituye factura fiscal.', W / 2, H - 7, { align: 'center' })
  if (r.aplicaciones.length > 3) {
    doc.addPage()
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11)
    doc.text(`Detalle de aplicaciones · Recibo ${r.historico ? 'PV' : 'AB'}-${r.id}`, x, 18)
    // En los pagos sin snapshots, omitir también las columnas de saldo del anexo.
    const conSaldos = r.aplicaciones.every(a =>
      a.saldo_venta_antes != null && a.saldo_venta_despues != null
    )
    autoTable(doc, {
      startY: 24,
      head: [conSaldos ? ['Venta', 'Abono', 'Antes', 'Después'] : ['Venta', 'Abono']],
      body: r.aplicaciones.map(a => conSaldos
        ? [`#${a.venta_id}`, moneda(a.monto), moneda(a.saldo_venta_antes!), moneda(a.saldo_venta_despues!)]
        : [`#${a.venta_id}`, moneda(a.monto)]
      ),
      styles: {fontSize: 8, cellPadding: 2},
      headStyles: {fillColor: [58, 64, 72]},
      columnStyles: {1:{halign:'right'},2:{halign:'right'},3:{halign:'right'}},
      margin: {left: x, right: x},
    })
  }
  const nombre = `recibo_abono_cliente_${r.cliente_id}_${r.historico ? 'pago' : 'folio'}_${r.id}.pdf`
  doc.save(nombre)
}
