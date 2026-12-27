// Sedes con base propia detras de la misma direccion. Cada una es una fila de Restaurante con slug
// "sede-<centro>" (ej. sede-421) y estado "SEDE": el usuario entra a ella segun su centro de operacion.
// Los usuarios se crean en la base principal y se copian a la sede al iniciar sesion.
import { platformPrisma } from './platformPrisma.js';
import { getTenantPrisma } from './tenantManager.js';

export const ESTADO_SEDE = 'SEDE';
export const NOMBRE_PRINCIPAL = 'ASADOS SANTACRUZ MALAMBO';
const PREFIJO = 'sede-';
export const centroDeSede = (sede) => String(sede.slug).slice(PREFIJO.length);

export async function sedesActivas() {
  try {
    return await platformPrisma.restaurante.findMany({ where: { estado: ESTADO_SEDE }, orderBy: { slug: 'asc' } });
  } catch {
    return [];
  }
}

export const clienteSede = (sede) => getTenantPrisma(sede.dbUrl);

// A donde entra un usuario de la base principal segun sus centros: { sede: null } es la principal.
// Si tiene centros de una sede y ademas de otra (o de la principal), debe elegir: { opciones, principal }.
export function sedeSegunCentros(codigos, sedes) {
  const suyas = sedes.filter((sede) => codigos.includes(centroDeSede(sede)));
  if (!suyas.length) return { sede: null };
  const centrosSedes = new Set(sedes.map(centroDeSede));
  const principal = codigos.some((codigo) => !centrosSedes.has(codigo));
  if (!principal && suyas.length === 1) return { sede: suyas[0] };
  return { opciones: suyas, principal };
}

// Deja en la sede el mismo usuario, clave y roles de la base principal, con solo el centro de la sede.
export async function copiarUsuarioASede(principal, destino, usuario, centro) {
  const roles = await principal.usuarioRol.findMany({ where: { usuarioId: usuario.id }, include: { rol: true } });
  const existente = await destino.usuario.findUnique({ where: { id: usuario.id } })
    || await destino.usuario.findFirst({ where: { usuario: { equals: usuario.usuario, mode: 'insensitive' } } });
  const datos = {
    usuario: usuario.usuario,
    nombre: usuario.nombre,
    correo: usuario.correo,
    passwordHash: usuario.passwordHash,
    activo: usuario.activo,
    modulosFacturacion: usuario.modulosFacturacion,
  };
  return destino.$transaction(async (tx) => {
    const copia = existente
      ? await tx.usuario.update({ where: { id: existente.id }, data: datos })
      : await tx.usuario.create({ data: { id: usuario.id, ...datos } });
    const rolesSede = await tx.rol.findMany({ where: { nombre: { in: roles.map(({ rol }) => rol.nombre) } } });
    await tx.usuarioRol.deleteMany({ where: { usuarioId: copia.id } });
    await tx.usuarioRol.createMany({ data: rolesSede.map((rol) => ({ usuarioId: copia.id, rolId: rol.id })) });
    await tx.usuarioCentroOperacion.deleteMany({ where: { usuarioId: copia.id } });
    await tx.usuarioCentroOperacion.create({ data: { usuarioId: copia.id, centroOperacionCodigo: centro } });
    return copia;
  });
}
