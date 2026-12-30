'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabaseClient'


const RRHH_LOGO_URL = '/Logo%20Tech%209_Fondo%20Transparente.png'
type Area = {
  id: number
  codigo: string
  nombre: string
  activo: boolean
}

type Cliente = {
  id: number
  nombre: string
  nit: string | null
}

type Empresa = {
  id: number
  nombre: string
}

type Division = {
  id: number
  nombre: string
}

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
  bono_produccion_diario: number
  cliente_id: number | null
  empresa_id: number | null
  division_id: number | null
  observaciones: string | null
  updated_at: string | null
}

type Distribucion = {
  id: number
  empleado_id: number
  area_id: number
  porcentaje: number
}

type FormState = {
  id: number | null
  revision: string | null
  codigo: string
  nombre: string
  dpi: string
  nit: string
  telefono: string
  direccion: string
  fecha_ingreso: string
  estado: 'ACTIVO' | 'BAJA'
  fecha_baja: string
  motivo_baja: string
  salario_base: string
  bono_produccion_diario: string
  cliente_id: string
  empresa_id: string
  division_id: string
  observaciones: string
}

const emptyForm = (): FormState => ({
  id: null,
  revision: null,
  codigo: '',
  nombre: '',
  dpi: '',
  nit: '',
  telefono: '',
  direccion: '',
  fecha_ingreso: '',
  estado: 'ACTIVO',
  fecha_baja: '',
  motivo_baja: '',
  salario_base: '',
  bono_produccion_diario: '',
  cliente_id: '',
  empresa_id: '',
  division_id: '',
  observaciones: '',
})

const toNum = (value: string | number | null | undefined) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

const money = (value: string | number | null | undefined) => `Q${toNum(value).toFixed(2)}`

const todayISO = () => {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guatemala', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date())
  const valor = (tipo: string) => partes.find((parte) => parte.type === tipo)?.value || ''
  return `${valor('year')}-${valor('month')}-${valor('day')}`
}

export default function RrhhEmpleadosPage() {
  const [empleados, setEmpleados] = useState<Empleado[]>([])
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [empresas, setEmpresas] = useState<Empresa[]>([])
  const [divisiones, setDivisiones] = useState<Division[]>([])
  const [areas, setAreas] = useState<Area[]>([])
  const [distribuciones, setDistribuciones] = useState<Distribucion[]>([])

  const [form, setForm] = useState<FormState>(emptyForm())
  const [porcentajes, setPorcentajes] = useState<Record<number, string>>({})

  const [busqueda, setBusqueda] = useState('')
  const [estadoFiltro, setEstadoFiltro] = useState<'ACTIVO' | 'BAJA' | 'TODOS'>('ACTIVO')
  const [loading, setLoading] = useState(true)
  const [datosListos, setDatosListos] = useState(false)
  const [distribucionOriginal, setDistribucionOriginal] = useState<Record<number, string>>({})
  const [saving, setSaving] = useState(false)
  const [mensaje, setMensaje] = useState('')

  const cargarTodo = async () => {
    setLoading(true)
    setDatosListos(false)
    setMensaje('')
    try {
      const [empleadosRes, clientesRes, empresasRes, divisionesRes, areasRes, distRes] = await Promise.all([
        supabase
          .from('rrhh_empleados')
          .select(
            'id,codigo,nombre_completo,dpi,nit,telefono,direccion,fecha_ingreso,fecha_baja,motivo_baja,estado,salario_base,bono_produccion_diario,cliente_id,empresa_id,division_id,observaciones,updated_at'
          )
          .order('nombre_completo', { ascending: true }),
        supabase.from('clientes').select('id,nombre,nit').order('nombre', { ascending: true }),
        supabase.from('empresas').select('id,nombre').order('nombre', { ascending: true }),
        supabase.from('divisiones').select('id,nombre').order('nombre', { ascending: true }),
        supabase
          .from('rrhh_areas')
          .select('id,codigo,nombre,activo')
          .order('id', { ascending: true }),
        supabase.from('rrhh_empleado_distribucion').select('id,empleado_id,area_id,porcentaje'),
      ])

      const errorCarga = [empleadosRes, clientesRes, empresasRes, divisionesRes, areasRes, distRes].find((r) => r.error)?.error
      if (errorCarga) throw new Error(errorCarga.message)

      setEmpleados((empleadosRes.data || []) as Empleado[])
      setClientes((clientesRes.data || []) as Cliente[])
      setEmpresas((empresasRes.data || []) as Empresa[])
      setDivisiones((divisionesRes.data || []) as Division[])
      setAreas((areasRes.data || []) as Area[])
      setDistribuciones((distRes.data || []) as Distribucion[])

      setDatosListos(true)
      return true
    } catch (error) {
      setMensaje(`No se pudieron cargar los datos: ${error instanceof Error ? error.message : String(error)}. Actualiza antes de guardar.`)
      return false
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    cargarTodo()
  }, [])

  useEffect(() => {
    if (areas.length === 0) return

    setPorcentajes((prev) => {
      if (Object.keys(prev).length > 0) return prev

      const inicial: Record<number, string> = {}
      areas.forEach((area) => {
        inicial[area.id] = '0'
      })
      return inicial
    })
  }, [areas])

  const clientesMap = useMemo(() => {
    const map = new Map<number, Cliente>()
    clientes.forEach((cliente) => map.set(cliente.id, cliente))
    return map
  }, [clientes])

  const empresasMap = useMemo(() => {
    const map = new Map<number, Empresa>()
    empresas.forEach((empresa) => map.set(empresa.id, empresa))
    return map
  }, [empresas])

  const divisionesMap = useMemo(() => {
    const map = new Map<number, Division>()
    divisiones.forEach((division) => map.set(division.id, division))
    return map
  }, [divisiones])

  const empleadosFiltrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase()

    return empleados.filter((empleado) => {
      const estadoOk = estadoFiltro === 'TODOS' || empleado.estado === estadoFiltro
      const texto = `${empleado.codigo} ${empleado.nombre_completo} ${empleado.dpi || ''} ${empleado.nit || ''}`.toLowerCase()
      const textoOk = q === '' || texto.includes(q)
      return estadoOk && textoOk
    })
  }, [busqueda, empleados, estadoFiltro])

  const totalDistribucion = useMemo(() => {
    return Object.values(porcentajes).reduce((acc, value) => acc + Math.round(toNum(value) * 100), 0) / 100
  }, [porcentajes])
  const cambioDistribucion = form.id === null || [...new Set([...Object.keys(porcentajes), ...Object.keys(distribucionOriginal)])]
    .some((id) => toNum(porcentajes[Number(id)]) !== toNum(distribucionOriginal[Number(id)]))
  const areasVisibles = areas.filter((area) => area.activo || toNum(porcentajes[area.id]) > 0 || toNum(distribucionOriginal[area.id]) > 0)
  const ocupados = useMemo(() => new Set(empleados.filter((e) => e.id !== form.id && e.cliente_id !== null).map((e) => e.cliente_id)), [empleados, form.id])

  const salarioDiario = useMemo(() => toNum(form.salario_base) / 30, [form.salario_base])
  const salarioHora = useMemo(() => salarioDiario / 8, [salarioDiario])
  const horaExtra = useMemo(() => salarioHora * 1.5, [salarioHora])

  const limpiarFormulario = () => {
    const inicial: Record<number, string> = {}
    areas.forEach((area) => {
      inicial[area.id] = '0'
    })

    setForm(emptyForm())
    setDistribucionOriginal({})
    setPorcentajes(inicial)
    setMensaje('')
  }

  const seleccionarEmpleado = (empleado: Empleado) => {
    const distEmpleado = distribuciones.filter((dist) => dist.empleado_id === empleado.id)
    const nuevoPorcentaje: Record<number, string> = {}

    areas.forEach((area) => {
      const item = distEmpleado.find((dist) => dist.area_id === area.id)
      nuevoPorcentaje[area.id] = item ? String(item.porcentaje) : '0'
    })

    setForm({
      id: empleado.id,
      revision: empleado.updated_at,
      codigo: empleado.codigo || '',
      nombre: empleado.nombre_completo || '',
      dpi: empleado.dpi || '',
      nit: empleado.nit || '',
      telefono: empleado.telefono || '',
      direccion: empleado.direccion || '',
      fecha_ingreso: empleado.fecha_ingreso || '',
      estado: empleado.estado || 'ACTIVO',
      fecha_baja: empleado.fecha_baja || '',
      motivo_baja: empleado.motivo_baja || '',
      salario_base: String(empleado.salario_base ?? 0),
      bono_produccion_diario: String(empleado.bono_produccion_diario ?? 0),
      cliente_id: empleado.cliente_id ? String(empleado.cliente_id) : '',
      empresa_id: empleado.empresa_id ? String(empleado.empresa_id) : '',
      division_id: empleado.division_id ? String(empleado.division_id) : '',
      observaciones: empleado.observaciones || '',
    })

    setPorcentajes(nuevoPorcentaje)
    setDistribucionOriginal({ ...nuevoPorcentaje })
    setMensaje('')
  }

  const validar = () => {
    if (!form.codigo.trim()) return 'Ingrese un código o ID interno del empleado.'
    if (!form.nombre.trim()) return 'Ingrese el nombre del empleado.'
    if (!form.fecha_ingreso) return 'Ingrese la fecha de ingreso.'
    if (!datosListos || loading) return 'Actualiza los datos antes de guardar.'
    if (form.id !== null && !form.revision) return 'Selecciona nuevamente el empleado antes de guardar.'
    if (form.id !== null && empleados.find((e) => e.id === form.id)?.updated_at !== form.revision) return 'El empleado cambió. Selecciónalo nuevamente antes de guardar.'
    const decimalValido = (value: string, max = Infinity) => /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value.trim()) && Number.isFinite(Number(value)) && Number(value) <= max
    if (!decimalValido(form.salario_base)) return 'Ingrese un salario válido, no negativo y de hasta dos decimales.'
    if (!decimalValido(form.bono_produccion_diario || '0')) return 'Ingrese un bono válido, no negativo y de hasta dos decimales.'
    if (Object.values(porcentajes).some((value) => !decimalValido(value || '0', 100))) return 'Los porcentajes deben estar entre 0 y 100, con hasta dos decimales.'
    if (cambioDistribucion && totalDistribucion !== 100) return 'La distribución nueva o modificada debe sumar exactamente 100%.'
    if (cambioDistribucion && areas.some((area) => !area.activo && toNum(porcentajes[area.id]) > 0)) return 'No se pueden asignar porcentajes a áreas inactivas.'
    const anterior = empleados.find((e) => e.id === form.id)
    if (form.cliente_id && Number(form.cliente_id) !== anterior?.cliente_id && ocupados.has(Number(form.cliente_id))) return 'El cliente seleccionado ya pertenece a otro empleado.'
    return ''
  }

  const guardarEmpleado = async () => {
    if (saving || loading) return
    const errorValidacion = validar()
    if (errorValidacion) {
      setMensaje(errorValidacion)
      return
    }
    setSaving(true)
    setMensaje('')
    try {
      const payload = {
        codigo: form.codigo.trim(),
        nombre_completo: form.nombre.trim(),
        dpi: form.dpi.trim() || null,
        nit: form.nit.trim() || null,
        telefono: form.telefono.trim() || null,
        direccion: form.direccion.trim() || null,
        fecha_ingreso: form.fecha_ingreso,
        salario_base: Number(form.salario_base),
        bono_produccion_diario: Number(form.bono_produccion_diario || '0'),
        cliente_id: form.cliente_id ? Number(form.cliente_id) : null,
        empresa_id: form.empresa_id ? Number(form.empresa_id) : null,
        division_id: form.division_id ? Number(form.division_id) : null,
        observaciones: form.observaciones.trim() || null,
      }
      const filasDistribucion = Object.entries(porcentajes)
        .map(([areaId, porcentaje]) => ({ area_id: Number(areaId), porcentaje: Number(porcentaje || '0') }))
        .filter((row) => row.porcentaje > 0)
      const { data, error } = await supabase.rpc('rrhh_guardar_empleado_operativo', {
        p_id: form.id,
        p_revision: form.revision,
        p_datos: payload,
        p_distribucion: filasDistribucion,
      })
      if (error) throw new Error(error.message)
      if (!data?.id || !data?.revision) {
        setDatosListos(false)
        setMensaje('No se recibió confirmación del guardado. Actualiza y verifica el registro antes de volver a intentar.')
        return
      }
      limpiarFormulario()
      const recargado = await cargarTodo()
      setMensaje(recargado ? 'Empleado y distribución guardados correctamente.' : 'Empleado guardado. No se pudo actualizar la lista; vuelve a cargar los datos.')
    } catch (error) {
      setMensaje(`No se pudo confirmar el guardado: ${error instanceof Error ? error.message : String(error)}. Si se interrumpió la conexión, actualiza antes de reintentar.`)
    } finally {
      setSaving(false)
    }
  }

  const cambiarEstado = async (empleado: Empleado, accion: 'BAJA' | 'REACTIVAR', fecha: string | null, motivo: string) => {
    if (saving || loading || !datosListos) return
    if (!empleado.updated_at) {
      setMensaje('Actualiza la lista antes de cambiar el estado laboral.')
      return
    }
    setSaving(true)
    setMensaje('')
    try {
      const { data, error } = await supabase.rpc('rrhh_cambiar_estado_empleado_operativo', {
        p_id: empleado.id,
        p_revision: empleado.updated_at,
        p_accion: accion,
        p_fecha: fecha,
        p_motivo: motivo,
      })
      if (error) throw new Error(error.message)
      const esperado = accion === 'BAJA' ? 'BAJA' : 'ACTIVO'
      if (Number(data?.id) !== empleado.id || !data?.revision || data?.estado !== esperado) {
        setDatosListos(false)
        setMensaje('No se recibió confirmación del cambio. Actualiza y verifica el estado antes de reintentar.')
        return
      }
      if (form.id === empleado.id) limpiarFormulario()
      const recargado = await cargarTodo()
      setMensaje(recargado
        ? (accion === 'BAJA' ? 'Empleado dado de baja correctamente.' : 'Empleado reactivado correctamente.')
        : 'Operación confirmada. No se pudo recargar la lista; actualiza los datos.')
    } catch (error) {
      setDatosListos(false)
      setMensaje(`No se pudo confirmar el cambio de estado: ${error instanceof Error ? error.message : String(error)}. Actualiza antes de reintentar.`)
    } finally {
      setSaving(false)
    }
  }

  const darDeBaja = async (empleado: Empleado) => {
    if (saving || loading || !datosListos || empleado.estado !== 'ACTIVO') return
    const motivo = window.prompt(`Motivo de baja para ${empleado.nombre_completo}:`, '')
    if (motivo === null) return
    if (!motivo.trim() || motivo.trim().length > 1000) {
      setMensaje('Indica un motivo de entre 1 y 1000 caracteres.')
      return
    }
    const fecha = window.prompt('Fecha de baja en formato YYYY-MM-DD:', todayISO())
    if (fecha === null) return
    const valor = fecha.trim()
    const d = new Date(`${valor}T00:00:00Z`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(valor) || !Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== valor || valor < empleado.fecha_ingreso || valor > todayISO()) {
      setMensaje('La fecha de baja debe ser válida y estar entre la fecha de ingreso y hoy.')
      return
    }
    if (!window.confirm(`¿Dar de baja a ${empleado.nombre_completo} con fecha ${valor}? Esta acción no confirma pagos ni genera un finiquito.`)) return
    await cambiarEstado(empleado, 'BAJA', valor, motivo.trim())
  }

  const reactivar = async (empleado: Empleado) => {
    if (saving || loading || !datosListos || empleado.estado !== 'BAJA') return
    const motivo = window.prompt(`Motivo para corregir la baja de ${empleado.nombre_completo} (no es una nueva contratación):`, '')
    if (motivo === null) return
    if (!motivo.trim() || motivo.trim().length > 1000) {
      setMensaje('Indica un motivo de entre 1 y 1000 caracteres.')
      return
    }
    if (!window.confirm(`¿Reactivar a ${empleado.nombre_completo} para corregir una baja equivocada?`)) return
    await cambiarEstado(empleado, 'REACTIVAR', null, motivo.trim())
  }

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="flex items-start gap-4 mb-5">
        <img src={RRHH_LOGO_URL} alt="Logo Tech Nine" className="h-12" />

        <div>
          <h1 className="text-2xl font-bold">Recursos Humanos — Empleados</h1>
          <p className="text-sm text-gray-600">
            Registro base de empleados, salario, bono de producción y distribución contable por áreas.
          </p>
        </div>

        <Link
          href="/rrhh"
          className="ml-auto bg-slate-700 hover:bg-slate-800 text-white px-4 py-2 rounded text-sm"
        >
          Volver a RRHH
        </Link>
      </div>

      {mensaje && <div className="mb-4 border rounded p-3 text-sm bg-slate-50">{mensaje}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="border rounded-lg p-4 bg-white shadow-sm">
          <fieldset disabled={saving || loading || !datosListos} className="min-w-0">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold">Datos del empleado</h2>

            <button
              type="button"
              onClick={limpiarFormulario}
              className="bg-slate-200 hover:bg-slate-300 px-3 py-2 rounded text-sm"
            >
              Nuevo empleado
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">ID / código</label>
              <input
                className="w-full border rounded px-3 py-2"
                value={form.codigo}
                onChange={(e) => setForm({ ...form, codigo: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Nombre</label>
              <input
                className="w-full border rounded px-3 py-2"
                value={form.nombre}
                onChange={(e) => setForm({ ...form, nombre: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">DPI</label>
              <input
                className="w-full border rounded px-3 py-2"
                value={form.dpi}
                onChange={(e) => setForm({ ...form, dpi: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">NIT</label>
              <input
                className="w-full border rounded px-3 py-2"
                value={form.nit}
                onChange={(e) => setForm({ ...form, nit: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Teléfono</label>
              <input
                className="w-full border rounded px-3 py-2"
                value={form.telefono}
                onChange={(e) => setForm({ ...form, telefono: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Fecha ingreso</label>
              <input
                type="date"
                className="w-full border rounded px-3 py-2"
                value={form.fecha_ingreso}
                onChange={(e) => setForm({ ...form, fecha_ingreso: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Salario base mensual</label>
              <input
                type="number"
                className="w-full border rounded px-3 py-2"
                value={form.salario_base}
                onChange={(e) => setForm({ ...form, salario_base: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Bono producción diario</label>
              <input
                type="number"
                className="w-full border rounded px-3 py-2"
                value={form.bono_produccion_diario}
                onChange={(e) => setForm({ ...form, bono_produccion_diario: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Empresa</label>
              <select
                className="w-full border rounded px-3 py-2"
                value={form.empresa_id}
                onChange={(e) => setForm({ ...form, empresa_id: e.target.value })}
              >
                <option value="">Sin empresa fija</option>
                {empresas.map((empresa) => (
                  <option key={empresa.id} value={empresa.id}>
                    {empresa.nombre}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">División</label>
              <select
                className="w-full border rounded px-3 py-2"
                value={form.division_id}
                onChange={(e) => setForm({ ...form, division_id: e.target.value })}
              >
                <option value="">Sin división fija</option>
                {divisiones.map((division) => (
                  <option key={division.id} value={division.id}>
                    {division.nombre}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold mb-1">Cliente relacionado</label>
              <select
                className="w-full border rounded px-3 py-2"
                value={form.cliente_id}
                onChange={(e) => setForm({ ...form, cliente_id: e.target.value })}
              >
                <option value="">No vinculado a cliente</option>
                {clientes.map((cliente) => (
                  <option key={cliente.id} value={cliente.id} disabled={ocupados.has(cliente.id) && String(cliente.id) !== form.cliente_id}>
                    {cliente.nombre} {cliente.nit ? `— ${cliente.nit}` : ''}{ocupados.has(cliente.id) ? ' (vinculado)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold mb-1">Dirección</label>
              <input
                className="w-full border rounded px-3 py-2"
                value={form.direccion}
                onChange={(e) => setForm({ ...form, direccion: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-4">
            <div className="border rounded p-3">
              <div className="text-xs text-gray-600">Salario diario</div>
              <div className="text-lg font-bold">{money(salarioDiario)}</div>
            </div>

            <div className="border rounded p-3">
              <div className="text-xs text-gray-600">Hora normal</div>
              <div className="text-lg font-bold">{money(salarioHora)}</div>
            </div>

            <div className="border rounded p-3">
              <div className="text-xs text-gray-600">Hora extra 1.5</div>
              <div className="text-lg font-bold">{money(horaExtra)}</div>
            </div>
          </div>

          <div className="mt-4 border rounded p-3">
            <div className="flex items-center justify-between mb-2">
              <h3 className="font-semibold text-sm">Distribución contable por áreas</h3>
              <span className={totalDistribucion === 100 ? 'font-bold text-emerald-700' : 'font-bold text-amber-700'}>
                Total: {totalDistribucion.toFixed(2)}%
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {areasVisibles.map((area) => (
                <div key={area.id}>
                  <label className="block text-xs font-semibold mb-1">{area.nombre}{!area.activo ? ' (inactiva)' : ''}</label>
                  <input
                    type="number"
                    min="0" max="100" step="0.01"
                    className="w-full border rounded px-3 py-2"
                    value={porcentajes[area.id] ?? '0'}
                    onChange={(e) => setPorcentajes({ ...porcentajes, [area.id]: e.target.value })}
                  />
                </div>
              ))}
            </div>
          </div>

          {totalDistribucion !== 100 && <p className="mt-2 text-xs text-amber-800">{cambioDistribucion ? 'Asigna exactamente el 100% para guardar la distribución.' : 'Distribución pendiente de completar. Puedes guardar otros datos sin modificarla.'}</p>}
          <p className="mt-4 text-xs text-gray-600">Estado laboral: utiliza las acciones Dar de baja o Reactivar de la lista. Los datos siguientes son de consulta.</p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-2">
            <div>
              <label className="block text-xs font-semibold mb-1">Estado</label>
              <select
                className="w-full border rounded px-3 py-2"
                value={form.estado}
                disabled
              >
                <option value="ACTIVO">Activo</option>
                <option value="BAJA">Dado de baja</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Fecha baja</label>
              <input
                type="date"
                className="w-full border rounded px-3 py-2"
                value={form.fecha_baja}
                readOnly
                disabled
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Motivo baja</label>
              <input
                className="w-full border rounded px-3 py-2"
                value={form.motivo_baja}
                readOnly
                disabled
              />
            </div>
          </div>

          <div className="mt-3">
            <label className="block text-xs font-semibold mb-1">Observaciones</label>
            <textarea
              className="w-full border rounded px-3 py-2"
              rows={3}
              value={form.observaciones}
              onChange={(e) => setForm({ ...form, observaciones: e.target.value })}
            />
          </div>

          <div className="flex gap-2 mt-4">
            <button
              type="button"
              onClick={guardarEmpleado}
              disabled={saving || loading || !datosListos}
              className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white px-4 py-2 rounded"
            >
              {saving ? 'Guardando...' : 'Guardar empleado'}
            </button>

            <button
              type="button"
              onClick={limpiarFormulario}
              className="bg-slate-200 hover:bg-slate-300 px-4 py-2 rounded"
            >
              Limpiar
            </button>
          </div>
          </fieldset>
        </section>

        <section className="border rounded-lg p-4 bg-white shadow-sm">
          <h2 className="font-semibold mb-3">Empleados registrados</h2>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-3">
            <input
              className="border rounded px-3 py-2 md:col-span-2"
              placeholder="Buscar por ID, nombre, DPI o NIT"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />

            <select
              className="border rounded px-3 py-2"
              value={estadoFiltro}
              onChange={(e) => setEstadoFiltro(e.target.value as 'ACTIVO' | 'BAJA' | 'TODOS')}
            >
              <option value="ACTIVO">Activos</option>
              <option value="BAJA">Dados de baja</option>
              <option value="TODOS">Todos</option>
            </select>
          </div>

          <button
            type="button"
            onClick={cargarTodo}
            disabled={loading || saving}
            className="mb-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-4 py-2 rounded"
          >
            {loading ? 'Cargando...' : 'Actualizar'}
          </button>

          <div className="max-h-[690px] overflow-auto border rounded">
            <table className="w-full text-sm">
              <thead className="bg-slate-200 sticky top-0">
                <tr>
                  <th className="p-2 text-left">ID</th>
                  <th className="p-2 text-left">Empleado</th>
                  <th className="p-2 text-left">Salario</th>
                  <th className="p-2 text-left">Bono diario</th>
                  <th className="p-2 text-left">Cliente</th>
                  <th className="p-2 text-left">Empresa / división</th>
                  <th className="p-2 text-left">Distribución</th>
                  <th className="p-2 text-left">Estado</th>
                  <th className="p-2 text-left">Acciones</th>
                </tr>
              </thead>

              <tbody>
                {empleadosFiltrados.map((empleado) => {
                  const cliente = empleado.cliente_id ? clientesMap.get(empleado.cliente_id) : null
                  const empresa = empleado.empresa_id ? empresasMap.get(empleado.empresa_id) : null
                  const division = empleado.division_id ? divisionesMap.get(empleado.division_id) : null
                  const totalArea = distribuciones.filter((d) => d.empleado_id === empleado.id).reduce((sum, d) => sum + Math.round(toNum(d.porcentaje) * 100), 0) / 100

                  return (
                    <tr key={empleado.id} className="border-t align-top">
                      <td className="p-2 font-semibold">{empleado.codigo}</td>
                      <td className="p-2">
                        <div className="font-semibold">{empleado.nombre_completo}</div>
                        <div className="text-xs text-gray-600">Ingreso: {empleado.fecha_ingreso}</div>
                        {empleado.dpi && <div className="text-xs text-gray-600">DPI: {empleado.dpi}</div>}
                      </td>
                      <td className="p-2">{money(empleado.salario_base)}</td>
                      <td className="p-2">{money(empleado.bono_produccion_diario)}</td>
                      <td className="p-2">{cliente?.nombre || '—'}</td>
                      <td className="p-2">
                        <div>{empresa?.nombre || '—'}</div>
                        <div className="text-xs text-gray-600">{division?.nombre || '—'}</div>
                      </td>
                      <td className="p-2"><span className={totalArea === 100 ? 'text-emerald-700' : 'text-amber-800'}>{totalArea === 0 ? 'Sin asignar' : `${totalArea.toFixed(2)}%`}</span></td>
                      <td className="p-2">
                        <span className={empleado.estado === 'ACTIVO' ? 'font-semibold text-emerald-700' : 'font-semibold text-red-700'}>
                          {empleado.estado === 'ACTIVO' ? 'Activo' : 'Baja'}
                        </span>
                        {empleado.fecha_baja && <div className="text-xs text-gray-600">{empleado.fecha_baja}</div>}
                      </td>
                      <td className="p-2">
                        <div className="grid gap-1">
                          <button
                            type="button"
                            onClick={() => seleccionarEmpleado(empleado)}
                            disabled={saving || loading || !datosListos}
                            className="bg-slate-700 hover:bg-slate-800 text-white px-3 py-1 rounded"
                          >
                            Ver / Editar
                          </button>

                          {empleado.estado === 'ACTIVO' ? (
                            <button
                              type="button"
                              onClick={() => darDeBaja(empleado)}
                            disabled={saving || loading || !datosListos}
                              className="bg-red-600 hover:bg-red-700 text-white px-3 py-1 rounded"
                            >
                              Dar de baja
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => reactivar(empleado)}
                            disabled={saving || loading || !datosListos}
                              className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1 rounded"
                            >
                              Reactivar
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}

                {empleadosFiltrados.length === 0 && (
                  <tr>
                    <td className="p-3 text-gray-600" colSpan={9}>
                      No hay empleados con los filtros aplicados.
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
