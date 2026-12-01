# Seguridad

Este documento describe el modelo de amenazas, los controles implementados, cómo
se verifican y los riesgos residuales que el propietario del negocio debe conocer.

## 1. Modelo de amenazas

**Qué se protege**

- Dinero y cartera: saldos, cuotas, mora, caja y movimientos no deben poder alterarse.
- Datos personales: cédulas, teléfonos, direcciones, referencias y documentos de clientes.
- Identidad de los usuarios: una contraseña no debe permitir operar como otro rol.
- Integridad de la evidencia: cada cobro, anulación y ajuste debe ser atribuible y verificable.

**Amenazas consideradas**

| # | Amenaza | Se mitiga con |
|---|---|---|
| A1 | Robo o pérdida del teléfono | SQLCipher + cifrado de campos + claves en el Keystore |
| A2 | Acceso físico con el teléfono desbloqueado | Sesión con bloqueo por inactividad, `FLAG_SECURE`, acción explícita |
| A3 | Usuario de bajo nivel accede a datos de otro | RBAC en la capa de servicios + alcance por cobrador |
| A4 | Contraseña adivinada o forzada | PBKDF2 310 000 iteraciones, bloqueo a los 5 fallos |
| A5 | Inyección SQL | Consultas siempre parametrizadas; sin SQL concatenado |
| A6 | XSS / contenido hostil en campos de texto | React escapa por defecto; las cadenas se guardan como texto inerte |
| A7 | Manipulación del registro de auditoría | Cadena de hashes SHA-256 con verificación de integridad |
| A8 | Duplicar un cobro por doble toque | `idempotencyKey` + número de recibo único |
| A9 | Pago de más / saldo alterado | Rechazo de sobrepago y validación con Zod en el límite |
| A10 | Exportar datos para abrirlos en Excel | Escape de fórmulas (`=`, `+`, `-`, `@`) en los CSV |
| A11 | Copia de seguridad de Android filtra el cifrado | `allowBackup=false` y reglas de extracción vacías |
| A12 | Capturas de pantalla con datos de clientes | `FLAG_SECURE` en la actividad nativa |
| A13 | Aplicación WebView cargando contenido remoto | CSP estricto, `androidScheme=https`, sin contenido mixto, sin depuración WebView |
| A14 | Manipular valores en la interfaz | Los importes se validan y calculan en servicios, nunca en la UI |

## 2. Controles implementados

### 2.1 Autenticación

- Contraseñas con **PBKDF2-HMAC-SHA-256, 310 000 iteraciones** y sal de 16 bytes
  (`src/core/crypto.ts`). Se compara en tiempo constante.
- Regla de fortaleza: mínimo 10 caracteres con mayúscula, minúscula y número.
- **Bloqueo 15 minutos** tras 5 fallos consecutivos (`MAX_FAILED_ATTEMPTS = 5`).
- El mensaje de error es idéntico exista o no el usuario: no se revela la enumeración de cuentas.
- Sesión **solo en memoria**: cerrar la aplicación o dejar de usarla 15 minutos la invalida.
  La contraseña y su hash nunca se guardan.
- Operaciones sensibles exigen `requireFresh()` (confirmar contraseña reciente).
- Al crear un usuario se fuerza el cambio de contraseña en el primer inicio.

### 2.2 Autorización (RBAC)

- 5 roles: `admin`, `supervisor`, `collector`, `cashier`, `auditor` (`src/core/rbac.ts`).
- El permiso se valida **en cada método de servicio** con `assertPermission()`; la interfaz
  solo oculta botones. Saltarse la UI no otorga acceso.
- Los cobradores solo ven sus propios clientes, préstamos y rutas (`hasGlobalScope`).
- El rol no puede cambiarce a uno mismo ni desactivarse a sí mismo.

### 2.3 Cifrado

| Capa | Mecanismo | Dónde |
|---|---|---|
| Archivo de base de datos | SQLCipher (AES-256) en Android | `capacitor-driver.ts` |
| Columnas sensibles | AES-256-GCM con WebCrypto | `fields.ts` |
| Búsqueda exacta (cédula, teléfono) | Índice ciego HMAC-SHA-256 | `fields.ts` |
| Contraseñas | PBKDF2 310k | `crypto.ts` |
| Claves del dispositivo | Android Keystore mediante *Secure Storage* | `secret-store.ts` |

- Existen **tres claves independientes**: `fieldKey`, `lookupKey` y `dbPassphrase`.
  Quien calcula hashes no puede descifrar y viceversa.
- Un llavero a medias (falta una clave) se considera corrupción y la aplicación se niega a
  arrancar en lugar de generar claves nuevas que volverían ilegibles los datos existentes.
- **Nombres y apellidos quedan en claro** para poder listar y buscar; todo lo demás
  (documento, teléfonos, correo, dirección, sector, ocupación, referencias, notas) va cifrado.

### 2.4 Integridad financiera

- El dinero se guarda en **centavos enteros**; los cálculos de interés usan `BigInt`.
- La tabla de amortización se genera al crear el préstamo y no se reescribe.
- La mora se recalcula al consultar pero **se congela en cada pago**
  (`accruedMoraCents` / `moraAccruedThrough`): un cambio de parámetros futuros no reescribe
  el histórico.
- Los pagos rechazan el sobrepago (`unappliedCents > 0`) y usan `idempotencyKey`.
- Las anulaciones crean movimientos de caja compensatorios; **nunca borran historial**.
- Un desembolso exige permiso de aprobación, identidad verificada (si está configurado)
  y saldo suficiente en caja, salvo el override documentado del administrador.

### 2.5 Auditoría

- Cada acción sensible agrega una fila con el **hash de la anterior**
  (`prevHash | sha256(contenido)`), incluyendo actor, hora y detalle.
- Se escribe **en la misma transacción** que el cambio: o ambas cosas existen o ninguna.
- `verifyAudit()` recorre la cadena y reporta el número de secuencia exacto donde se rompió.
  La pantalla Auditoría tiene un botón de verificación.

### 2.6 Salida e interfaz

- React escapa todo lo que se renderiza; ninguna pantalla usa `dangerouslySetInnerHTML`.
- Los CSV neutralizan la inyección de fórmulas de hojas de cálculo.
- El ESC/POS elimina caracteres de control no deseados antes de imprimir.
- CSP en `index.html`: `script-src 'self' 'wasm-unsafe-eval'`, sin scripts remotos,
  `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`.

### 2.7 Plataforma Android

- `webContentsDebuggingEnabled=false`, `allowMixedContent=false`, `cleartext=false`.
- `androidScheme=https` y sin contenido mixto.
- `allowBackup=false` + `data_extraction_rules.xml` vacío: ni la copia en la nube ni la
  transferencia a otro dispositivo incluyen la base de datos o las preferencias.
- `FLAG_SECURE` bloquea capturas, grabación de pantalla y la vista previa del selector de apps.
- Permisos declarados: `INTERNET`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`
  (solo para georreferenciar cobros). No se solicitan contactos, micrófono, cámara ni SMS.

## 3. Cómo se verifica

```bash
npm test          # 17 archivos, 172 pruebas
npm run build     # typecheck estricto (strict: true) + bundle
npm audit         # falla con vulnerabilidades altas
```

Pruebas con cobertura directa de los controles anteriores:

| Control | Prueba |
|---|---|
| Bloqueo por intentos | `integration.test.ts` — "locks the account after five failures…" |
| Sesión inactiva | "expires idle sessions and clears them" |
| No revelar usuarios | "does not reveal whether the user exists" |
| Cifrado en reposo | "encrypts documents, phones and addresses at rest" |
| Texto hostil inerte | "stores hostile strings as inert text" |
| RBAC y alcance | `rbac.test.ts` + "scopes collectors to their own clients…" |
| Sobrepago e idempotencia | "rejects overpayment and applies idempotency keys" |
| Anulación exacta | "voids a payment and reverses cash and installments exactly" |
| Cadena de auditoría | "chains every financial action and detects tampering" |
| Inyección CSV | `reports.test.ts` — "neutralizes spreadsheet formula injection" |
| Contrato y recibo | `documents.test.ts` |
| Cifrado de documentos | `documents-upload.test.ts` |
| Reportes y método de cobro | `report-service.test.ts` |

Además, el flujo completo (alta de cliente → verificación → préstamo → desembolso →
cobro con firma → reportes → verificación de auditoría) se ejecutó a mano sobre la
aplicación compilada.

## 4. Riesgos residuales

Estos puntos no son fallos ocultos: son límites deliberados que conviene conocer.

1. **Si se pierden las claves del dispositivo, se pierden los datos.** No existe servidor
   ni recuperación. La contraseña del administrador no es una contraseña de recuperación.
   Genere una copia de seguridad exportada y guárdela cifrada fuera del teléfono.
2. **El modo web es solo de desarrollo.** En un navegador no hay Keystore de Android.
3. **Sin copia automática.** La ausencia de backup (una decisión de seguridad) implica
   riesgo de pérdida por robo o daño físico del equipo. Programe exportaciones periódicas.
4. **Un dispositivo desbloqueado y con la sesión activo es una ventana de acceso.**
   El bloqueo por inactividad es de 15 minutos; acórtelo si su contexto lo requiere.
5. **No hay segundo factor ni detección de dispositivo con root.** La defensa principal
   es la robustez de la contraseña y el bloqueo por intentos.
6. **La firma capturada es una firma manuscrita de evidencia, no una firma digital
   cualificada.** Su validez legal depende de la jurisdicción y de cómo se acredite.
7. **RawBT es una aplicación de terceros.** El ticket sale por ella; revise su configuración.
8. **Dependencias de terceros.** Se auditan en cada build (`npm audit` en CI). Revise los
   avisos de seguridad antes de publicar.

## 5. Reporte de vulnerabilidades

Si encuentra una vulnerabilidad, no abra un issue público: escriba al correo del
mantenedor con la descripción, los pasos para reproducirla y el impacto estimado.
Se confirmará la recepción y se coordinará la corrección antes de cualquier divulgación.
