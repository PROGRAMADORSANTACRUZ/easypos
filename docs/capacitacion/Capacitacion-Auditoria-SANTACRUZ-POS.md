# Capacitación SANTACRUZ POS para Auditoría y Contabilidad

**Dirigida a:** área de Auditoría y área Contable  
**Objetivo:** que el equipo sepa **dónde está cada dato**, **cómo se controla** cada operación y **cómo hacer consultas y auditorías** en el POS sin depender del área de sistemas.  
**Duración sugerida:** 4 sesiones de 2 horas (o 2 jornadas de 4 horas).  
**Requisito:** un usuario por persona con el rol **AUDITORÍA** (solo lectura). Ver la sección 1.1.

---

## Agenda

| Sesión | Tema | Duración |
|---|---|---|
| 1 | Acceso, roles, mapa del sistema y ciclo de una venta | 2 h |
| 2 | Caja: apertura, recogidas, egresos, cierre y cuadre por medio de pago | 2 h |
| 3 | Facturación electrónica (DIAN/Factus), devoluciones, cortesías, notas y Siesa | 2 h |
| 4 | Reportes, trazabilidad (Auditoría, historial, logs), señales de alerta y taller práctico | 2 h |

---

## Sesión 1. Acceso, roles y mapa del sistema

### 1.1 Rol recomendado: AUDITORÍA (solo consulta)

Crear en **Administración → Roles y permisos** un rol "AUDITORÍA" solo con permisos de **ver**. Así el auditor consulta todo sin poder crear, modificar ni anular.

| Módulo | Permiso |
|---|---|
| Facturas / Factura de venta | `facturas.ver`, `factura_venta.ver` |
| Caja | `caja.ver` |
| Devoluciones / Cortesías | `devoluciones.ver`, `cortesias.ver` |
| Notas crédito / débito / Retenciones | `notas_credito.ver`, `notas_debito.ver`, `retenciones.ver` |
| Cuentas por cobrar / Clientes | `cuentas.ver`, `clientes.ver` |
| Inventario, Movimientos, Bajas, Compras | `inventario.ver`, `movimientos.ver`, `compras.ver` |
| Reportes | `reportes.ver` |
| Auditoría (bitácora) | `auditoria.ver` |
| Logs de integraciones (DIAN/Siesa) | `logs_integraciones.ver` |
| Resoluciones y Tipos de documento | `resoluciones.ver`, `empresa.ver` |

> **Regla de oro:** el auditor **no** debe tener permisos de crear, editar, cerrar caja ni de supervisor. Lo que ve es exactamente lo que quedó registrado.

### 1.2 Mapa del sistema (menú)

- **Ventas:** Mesas, Cocina, Facturas (electrónica), Factura de venta (no electrónica), Devoluciones, Cortesías, Domicilios, Cuentas por cobrar, Clientes, Caja.
- **Inventario y Compras:** Productos, Kits, Costeo de platos, Inventario, Bajas, Bodegas, Movimientos, Compras, Proveedores.
- **Facturación DIAN:** Resoluciones, Notas crédito, Notas débito, Retenciones, Planos Siesa.
- **Parámetros:** Compañías, Centros de operación, Asignación de cajas, **Tipos de documentos** (prefijos, rangos, consecutivos, modo prueba).
- **Administración:** Usuarios, Roles y permisos, Empresa, **Auditoría**.
- **Reportes:** más de 20 reportes (ver la sesión 4).

### 1.3 Ciclo completo de una venta (lo que se audita)

```
Mesera toma pedido --> Cocina prepara --> (Prefactura impresa) --> Cajera cobra
      |                                                               |
      |  cada cambio queda en el historial del pedido                 |
      v                                                               v
 Pedido (mesa, mesera, productos, quién agregó)           Factura RM1C-n + pagos por medio
                                                                      |
                            +-------------------------+---------------+--------------+
                            v                         v                              v
                 DIAN vía Factus (CUFE)     Caja del turno (cuadre)        Siesa (contabilidad)
```

Puntos clave:
- Cada **pedido** guarda la mesa, la mesera responsable y **quién agregó cada producto**. Si otra mesera agrega a una mesa ajena, aparece "Agregado por …".
- Solo quien atiende la mesa (o un administrador) puede quitar o cambiar productos; otra mesera **solo puede agregar**.
- Cada **factura** queda amarrada a la **apertura de caja** (turno), al **cajero**, al **centro de operación** y a sus **medios de pago**.

---

## Sesión 2. Caja

### 2.1 Apertura
- La cajera abre caja con una **base** (ej. $300.000). Sin caja abierta **no se puede facturar**.
- Cada apertura guarda caja, cajero, fecha y hora, y base.

### 2.2 Recogidas parciales
- Cuando el **efectivo de ventas fuera de la base** llega a **$1.000.000**, el sistema avisa.
- Después de 3 avisos la recogida se vuelve **obligatoria**: no deja seguir facturando hasta hacerla.
- La recogida es **exacta de $1.000.000** y la base nunca se toca. El monto lo calcula el sistema; la cajera no lo digita.
- Reporte: **Recogidas de caja (parciales y cierre)**.

### 2.3 Ingresos y egresos
- **Ingreso:** dinero que entra a la caja (ej. más cambio). Se considera parte de la base.
- **Egreso:** salida de efectivo con **cuenta contable** (gasto o costo) y **motivo** obligatorios. Imprime una **tirilla de egreso** (usuario, monto, fecha y hora, total de egresos del turno, motivo, concepto y cuenta) para firma de quien entrega y de quien recibe.
- La tirilla del egreso se puede **reimprimir** desde Caja → Ver desglose; sale marcada "REIMPRESIÓN".

### 2.4 Cierre y cuadre
El cierre se cuadra **por medio de pago**:

| Concepto | Cómo se calcula |
|---|---|
| Base esperada | Base inicial + ingresos |
| Efectivo esperado (sin base) | Efectivo recibido (incluye propinas en efectivo) − egresos − recogidas |
| Datáfono, QR, transferencias | Total vendido por ese medio (incluye su propina) |
| Diferencia | Contado − esperado (sobrante + / faltante −) |

- Se **puede cerrar con faltante**: queda registrado en el cierre, en la tirilla y en la bitácora.
- **Cruce entre medios** (ej. una venta marcada en efectivo que se pagó con datáfono): requiere **usuario y clave de supervisor** y motivo. Se puede hacer al cerrar o **después** del cierre; en ese caso queda marcado "posterior al cierre".
- **Tirilla de cierre** con consecutivo. Trae: ventas de contado y a crédito, rango de facturas, formas de pago, **propinas por medio**, devoluciones, descuentos, productos más vendidos, egresos, recogidas, esperado, contado y diferencia. Se puede reimprimir desde el historial de Caja.
- Al cerrar, la sesión del cajero se cierra sola.

### 2.5 Corrección de medios de pago
- Si una factura quedó con el medio equivocado, se corrige con **"Corregir medios de pago"**. Solo se puede con la **caja abierta**, con **clave de supervisor** y **motivo**, y el total debe cuadrar.
- Cada corrección queda en la bitácora de Auditoría.

---

## Sesión 3. Facturación, DIAN, devoluciones y documentos

### 3.1 Tipos de documento
- **Factura electrónica (FEV, prefijo RM1C):** se reporta a la DIAN por medio de **Factus**. Resolución 18764103048210, rango 1 a 50.000.000, vigencia del 13/12/2025 al 13/12/2027.
- **Factura de venta (no electrónica):** documento interno; su estado DIAN es "NO APLICA".
- El **consecutivo** sale de Parámetros → Tipos de documentos ("Cons. próximo"). El sistema nunca repite un número.

### 3.2 Estados DIAN de una factura electrónica

| Estado | Significado | Qué revisar |
|---|---|---|
| Aceptada | Validada por la DIAN (tiene CUFE, fecha de validación y firma) | Nada |
| Aceptada (pruebas) | Aceptada solo en el ambiente de pruebas de Factus | **No tiene validez**: debe enviarse a la DIAN real |
| Pendiente / Prueba | Todavía no se ha enviado | Enviar con "Enviar a DIAN" |
| Error | Rechazada | Ver el motivo en el detalle y en Logs de integraciones |

- En el detalle de la factura se ven el número DIAN, el **CUFE** y el enlace al PDF. La tirilla trae el bloque legal: resolución, rango, vigencia, proveedor tecnológico (FACTUS S.A.S, NIT 901724254-1) y software (SANTACRUZ POS).
- Al cliente que tiene correo le llega **el PDF de nuestra tirilla** junto con el XML de la DIAN.

### 3.3 División de cuenta
- Se puede dividir en **partes iguales** o **por productos**, y emitir **una factura por parte** o **una factura con pagos separados**.
- En partes iguales, si una persona paga más y otra menos, cada factura sale por lo que pagó cada una; la suma debe dar el total.

### 3.4 Devoluciones
- Es un documento propio, con prefijo de devolución, contra una factura. Lleva **motivo** y **medio de devolución**.
- Si se devuelve en efectivo con la caja abierta, se registra como **egreso** del turno.
- Reintegra el inventario y se envía a Siesa.

### 3.5 Cortesías
- Son entregas **sin costo**, con consecutivo propio, cliente, motivo y valor comercial.
- **No** entran al cuadre de caja.
- La tirilla se puede reimprimir; sale marcada "REIMPRESIÓN".

### 3.6 Notas crédito, notas débito y retenciones
- Se ven en el detalle de la factura y en el reporte **Resumen de facturas y notas**.
- El "Neto" de la factura es: total + notas débito − notas crédito − retenciones.

### 3.7 Integración con Siesa
- Las facturas, devoluciones, recogidas y cierres generan documentos para Siesa.
- El estado de cada envío se ve en **Logs de integraciones** y en **Planos Siesa (TXT/XML)**.

---

## Sesión 4. Reportes y trazabilidad

### 4.1 Reportes clave para auditoría

| Reporte | Para qué sirve en auditoría |
|---|---|
| Ventas totales | Totales del periodo: subtotal, impuestos, notas, retenciones y neto |
| Detalle de facturas | Factura por factura (exportable a Excel) para cruzar con DIAN y Siesa |
| Resumen de facturas y notas | Facturas y notas por fecha, cajero, caja y tipo |
| Ventas por forma de pago | Cruzar con los extractos de datáfono, QR y bancos |
| Revisión diaria PDV | Revisión del día por punto de venta |
| Movimientos de caja | Ingresos, egresos y recogidas con usuario, cuenta y motivo |
| Recogidas de caja | Recogidas y cierre con consecutivo, responsable y saldo después de cada una |
| Movimiento de documentos de caja | Documentos de recogida (E) y cierre (G) para Siesa |
| Ventas por mesera / por mesa | Desempeño y concentración de ventas |
| Prefacturas impresas (trazabilidad) | Qué prefacturas se imprimieron y en qué terminó cada pedido (facturado, cancelado…) |
| Historial de pedidos | Cada cambio de cada pedido: quién, cuándo y qué |
| Consumo / Gastos de insumos | Costo y consumo de inventario |

### 4.2 Bitácoras de trazabilidad
- **Administración → Auditoría:** quién hizo qué y cuándo. Incluye crear, editar, cerrar caja, cruces, correcciones de pago, reenvíos a la DIAN y correos de facturas.
- **Historial de pedidos:** agregar, quitar y cambiar cantidades, cambiar de mesa y cancelar, con usuario y hora. Los productos cancelados se siguen viendo tachados.
- **Logs de integraciones:** lo que se envió a Factus y a Siesa y lo que respondieron. Sirve para revisar rechazos de la DIAN.
- **Costo por línea** de factura (costo del producto × cantidad), para analizar el margen.

### 4.3 Señales de alerta (lista de chequeo del auditor)

- [ ] Facturas en estado **Error**, **Pendiente** o **Aceptada (pruebas)** con más de 1 día.
- [ ] Cierres con **faltante** recurrente del mismo cajero.
- [ ] **Cruces entre medios** o **correcciones de medios de pago** frecuentes (revisar el motivo y el supervisor).
- [ ] **Egresos** sin soporte físico (tirilla firmada) o con cuentas contables poco usuales.
- [ ] **Cortesías** de valor alto, o siempre al mismo cliente o del mismo usuario.
- [ ] **Devoluciones en efectivo** el mismo día de la venta.
- [ ] **Prefacturas** impresas cuyo pedido terminó **cancelado** o no se facturó.
- [ ] Productos **quitados** de un pedido después de enviado a cocina (Historial de pedidos).
- [ ] Saltos en el consecutivo RM1C (comparar con el rango y con la DIAN).
- [ ] Recogidas obligatorias ignoradas (avisos al máximo), o efectivo alto fuera de la base durante mucho tiempo.

---

## Taller práctico (sesión 4, 45 minutos)

1. **Cuadre de un día:** tome un cierre de caja y compare su tirilla con los reportes *Ventas por forma de pago* y *Movimientos de caja* del mismo turno. Explique cada diferencia.
2. **Factura en la DIAN:** busque una factura, verifique su CUFE y su estado, y ubique su registro en *Logs de integraciones*.
3. **Trazabilidad de una mesa:** elija un pedido facturado y reconstruya en *Historial de pedidos* quién agregó, quitó o cambió productos.
4. **Egresos:** liste los egresos de la semana en *Movimientos de caja* y pida las tirillas firmadas de 3 de ellos.
5. **Prefacturas:** en *Prefacturas impresas*, identifique los pedidos con prefactura que no terminaron en factura.

## Preguntas frecuentes

- **¿El auditor puede dañar algo?** No, si su rol solo tiene permisos de "ver".
- **¿Se puede borrar una factura?** No. Se ajusta con una nota crédito o una devolución, y todo queda registrado.
- **¿Las mesas sin facturar entran al cierre?** No. El cierre solo suma las facturas emitidas en ese turno.
- **¿Dónde veo quién cambió algo?** En *Administración → Auditoría* y en *Historial de pedidos*.
- **¿Qué pasa si se cae el internet?** Las cajas con el programa instalado trabajan con su base de datos local.

## Evaluación (10 preguntas, al final)

1. ¿Qué permiso necesita el auditor para ver la bitácora?
2. ¿Cómo se calcula el efectivo esperado sin base en el cierre?
3. ¿Cuándo se vuelve obligatoria una recogida y de cuánto es?
4. ¿Qué datos trae la tirilla de egreso?
5. ¿Qué significa "Aceptada (pruebas)"?
6. ¿Dónde se ve el motivo de un rechazo de la DIAN?
7. ¿Qué se necesita para corregir el medio de pago de una factura?
8. ¿Las cortesías afectan el cuadre de caja?
9. ¿Qué reporte usa para saber en qué terminó una prefactura?
10. ¿Cómo identifica qué mesera agregó un producto a una mesa ajena?

### Respuestas (para el instructor)

1. `auditoria.ver`.
2. Efectivo recibido (con propinas en efectivo) − egresos − recogidas; la base se cuenta aparte.
3. Cuando el efectivo fuera de la base llega a $1.000.000; después de 3 avisos es obligatoria y siempre es de $1.000.000.
4. Usuario, caja, fecha y hora, monto, total de egresos del turno, motivo, concepto y cuenta contable.
5. Que la aceptó solo el ambiente de pruebas de Factus: no tiene validez ante la DIAN.
6. En el detalle de la factura y en *Logs de integraciones*.
7. Caja abierta, clave de supervisor, motivo y que el total cuadre.
8. No.
9. *Prefacturas impresas (trazabilidad)*.
10. En la cuenta de la mesa sale "Agregado por …" y queda en *Historial de pedidos*.
