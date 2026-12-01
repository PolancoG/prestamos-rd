# Préstamos RD

Sistema móvil de gestión de préstamos, cobros y cartera para negocios de crédito en la República Dominicana.
Funciona **sin internet**: los datos viven cifrados en el dispositivo y la aplicación se usa igual con o sin red.

| | |
|---|---|
| Clientes | Expediente, cédula/RNC, referencias, documentos y ubicación en el mapa |
| Préstamos | Interés fijo, sobre saldo o cuota fija; tabla de amortización inalterable |
| Mora | Se calcula por día, con gracia y tope, y **se congela en cada pago** |
| Contrato | PDF listo para imprimir, con número y hash de verificación |
| Cobros | Firma del cliente, recibo PDF y recibo ESC/POS para impresora POS |
| Rutas | Ruta diaria por cobrador, con visitas, "no pagó" y reprogramación |
| Caja | Caja disponible vs. dinero en la calle, aportes, retiros y gastos |
| Usuarios | 5 roles con permisos verificados en la capa de servicios |
| Reportes | Estado de resultados, desempeño por cobrador y exportación CSV |
| Auditoría | Registro encadenado con SHA-256: cualquier edición se detecta |

Moneda y formato: **RD$ / DOP / es-DO**. Todo el dinero se guarda en **centavos enteros**
(nunca flotantes) y los cálculos de interés usan `BigInt`.

---

## Requisitos

- Node.js 22 o superior y npm 11
- Para el APK: JDK 21 y el SDK de Android (o usar CI, que ya los tiene)

## Desarrollo

```bash
npm ci          # instala dependencias
npm run dev     # servidor de desarrollo (Vite)
npm test        # 17 archivos / 172 pruebas
npm run build   # typecheck + build de producción en dist/
npm run preview # sirve dist/
```

La primera vez que se abre la aplicación se crea el **administrador** y el negocio.
Ese usuario tiene todos los permisos y su contraseña es la que protege los datos cifrados.

### Modo web

`npm run dev` corre en el navegador con sql.js (SQLite en memoria) persistiendo en IndexedDB.
**Es solo para desarrollo y demostración**: en el navegador no existe el Almacenamiento Seguro de
Android, por lo que la clave del cifrado se guarda de forma menos protegida. En producción se
usa el APK.

## APK

```bash
npm run build          # genera dist/
npx cap sync android   # copia dist/ y los plugins al proyecto Android
cd android
./gradlew assembleDebug        # APK de prueba
./gradlew assembleRelease      # APK de publicación (firma de debug sin secretos)
```

El APK generado queda en `android/app/build/outputs/apk/`.

### Compilación automática (GitHub Actions)

El flujo `.github/workflows/android.yml` en cada push y pull request:

1. `npm ci`, typecheck, build web y **todas las pruebas**;
2. `npm audit` (falla con vulnerabilidades de severidad alta o superior);
3. `npx cap sync android` y `gradlew assembleDebug assembleRelease`;
4. Sube los APK como artefacto; en una etiqueta `v*` los adjunta a la release.

Para firmar la versión de publicación, agregue estos *secrets* al repositorio:

| Secret | Contenido |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Keystore en base64 (`base64 -w0 release.keystore`) |
| `ANDROID_KEYSTORE_PASSWORD` | Contraseña del keystore |
| `ANDROID_KEY_ALIAS` | Alias de la llave |
| `ANDROID_KEY_PASSWORD` | Contraseña de la llave |

Sin esos secrets la release se firma con la llave de debug (instalable, no sirve para tienda).

## Estructura

```
src/
  core/        dinero, fechas, interés, mora, asignación de pagos, RBAC,
               cifrado, cadena de auditoría, validación (Zod), PDF y ESC/POS
  data/        esquema SQLite, drivers (sql.js / SQLCipher), cifrado de campos
  services/    lógica de negocio: clientes, préstamos, pagos, caja, rutas,
               reportes, documentos, autenticación. Aquí se aplican los permisos
  documents/   contrato y recibo en PDF
  print/       descarga, compartir e impresión RawBT (ESC/POS)
  ui/          componentes compartidos, firma manuscrita, etiquetas
  pages/       pantallas de la aplicación
  app/         arranque, sesión, enrutador, dispositivo
tests/         pruebas unitarias y de integración
android/       proyecto nativo generado por Capacitor
```

## Impresión POS

En Android la impresión usa la aplicación **RawBT**: la aplicación envía el ticket en ESC/POS
codificado en base64 mediante un enlace `rawbt:`. En el navegador se ofrece el PDF para
descargar o compartir. No se necesita permiso de Bluetooth propio: RawBT gestiona la impresora.

## Documentación

- [SECURITY.md](SECURITY.md) — modelo de amenazas, controles y riesgos residuales
- `src/core/*.ts` están deliberadamente sin dependencias: son la parte más auditada
