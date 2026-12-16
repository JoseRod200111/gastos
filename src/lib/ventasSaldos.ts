/**
 * El crédito de una venta proviene únicamente de sus detalles marcados
 * "Pendiente de Pago". Los métodos de contado son pagos declarados en
 * la venta y NO generan una cuenta por cobrar por faltar un pago duplicado
 * en pagos_venta.
 *
 * Los abonos posteriores reducen el crédito existente; jamás crean deuda.
 * Al sincronizar por SQL una venta saldada, los detalles pendientes pueden
 * cambiar a otro método. Una venta así pasa a saldo 0 por su método actual.
 */
export const redondearCentavos = (valor: number) =>
  Math.round((valor + Number.EPSILON) * 100) / 100

export function esMetodoPendiente(
  formaPagoId: number | null,
  nombreMetodo: string | null | undefined,
  idsPendientes?: ReadonlySet<number>
): boolean {
  if (formaPagoId !== null && idsPendientes?.has(formaPagoId)) return true
  return String(nombreMetodo ?? '').toLocaleLowerCase('es').includes('pendiente')
}

/**
 * Los movimientos generados automáticamente al guardar un detalle de contado
 * documentan el cobro inicial, no un abono a la porción pendiente de esa venta.
 * Nunca deben descontarse de nuevo de otra línea marcada a crédito.
 */
export function esCobroAutomaticoDeDetalle(observaciones: string | null | undefined): boolean {
  return /pago\s+autom[aá]tico\s+desde\s+detalle\s+de\s+venta/i.test(observaciones || '')
}

export type LineaSaldoVenta = {
  importe: number
  forma_pago_id: number | null
  metodo?: string | null
}

export type ResultadoSaldoVenta = {
  total: number
  credito: number
  abonado: number
  pagado: number
  saldo: number
  excesoAbonos: number
  requiereRevision: boolean
  motivoRevision: string | null
}

/**
 * totalAbonos corresponde exclusivamente a pagos aplicables al crédito.
 * Los movimientos automáticos de contado deben excluirse de esta cifra.
 */
export function calcularSaldoVenta(
  lineas: ReadonlyArray<LineaSaldoVenta>,
  totalAbonos: number,
  idsPendientes?: ReadonlySet<number>
): ResultadoSaldoVenta {
  const total = redondearCentavos(lineas.reduce((s, l) => s + Number(l.importe || 0), 0))

  const credito = redondearCentavos(lineas.reduce((s, l) =>
    s + (esMetodoPendiente(l.forma_pago_id, l.metodo, idsPendientes)
      ? Number(l.importe || 0) : 0), 0))

  const abonadoReal = redondearCentavos(Math.max(0, Number(totalAbonos || 0)))
  const abonado = redondearCentavos(Math.min(credito, abonadoReal))
  const saldo = redondearCentavos(Math.max(0, credito - abonado))

  // En una venta exclusivamente de contado, los pagos_venta pueden ser
  // asientos de caja ya representados en el método del detalle: no son
  // sobrepagos a crédito. Solo alertar si exceden incluso el total vendido.
  const excesoAbonos = redondearCentavos(Math.max(
    0, abonadoReal - (credito > 0 ? credito : total)
  ))

  // Nunca crear deuda por una discrepancia entre movimientos de contado.
  const requiereRevision = excesoAbonos > 0.009

  return {
    total,
    credito,
    abonado,
    pagado: redondearCentavos(Math.max(0, total - saldo)),
    saldo,
    excesoAbonos,
    requiereRevision,
    motivoRevision: requiereRevision
      ? 'Existen abonos superiores al crédito actualmente marcado como pendiente. Revisar historial sin crear deuda adicional.'
      : null,
  }
}

/** Distribuye abonos sin venta_id solo entre créditos reales, por antigüedad. */
export function distribuirAbonosGenerales(
  ventas: ReadonlyArray<{ venta_id: number; fecha: string; credito: number; abonado: number }>,
  montoGeneral: number
): Record<number, number> {
  const adicionales: Record<number, number> = {}
  let restante = redondearCentavos(Math.max(0, Number(montoGeneral || 0)))

  const ordenadas = [...ventas].sort((a, b) =>
    a.fecha.localeCompare(b.fecha) || a.venta_id - b.venta_id)

  for (const v of ordenadas) {
    if (restante <= 0) break

    const sinCobrar = redondearCentavos(Math.max(0, v.credito - v.abonado))
    const monto = redondearCentavos(Math.min(restante, sinCobrar))

    if (monto <= 0) continue

    adicionales[v.venta_id] = monto
    restante = redondearCentavos(restante - monto)
  }

  return adicionales
}

/**
 * Identifica un cobro AB- que liquidó específicamente un detalle que ahora está
 * al contado. Ese pago existe en pagos_venta, pero NO se puede volver a restar
 * de las otras líneas que permanecen a crédito en una venta mixta.
 * Solo se reconoce si el ID, el importe y la venta coinciden en la BD.
 */
export type ReferenciaDetallePago = {
  id: number
  venta_id: number
  importe: number
  forma_pago_id: number | null
  metodo?: string | null
}

export function idDetalleConvertidoEnPago(observaciones: string | null | undefined): number | null {
  const match = /^Cobro al cambiar m[eé]todo en venta #(\d+), detalle #(\d+)$/i.exec((observaciones || '').trim())
  return match ? Number(match[2]) : null
}

export function esCobroDeDetalleConvertido(
  pago: { venta_id: number; monto: number; observaciones?: string | null },
  detallePorId: ReadonlyMap<number, ReferenciaDetallePago>
): boolean {
  const id = idDetalleConvertidoEnPago(pago.observaciones)

  if (id === null) return false

  const det = detallePorId.get(id)

  return Boolean(
    det &&
    det.venta_id === Number(pago.venta_id) &&
    Math.abs(Number(det.importe) - Number(pago.monto)) < 0.005 &&
    det.forma_pago_id !== null &&
    Boolean(det.metodo) &&
    !esMetodoPendiente(det.forma_pago_id, det.metodo)
  )
}
