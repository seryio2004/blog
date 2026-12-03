# Panel de Grafana del blog

Panel «Blog · Continuous Disintegration» (carpeta **Blog** en Grafana) con las
visitas y eventos que el Worker guarda en Workers Analytics Engine (dataset
`blog_analytics`). Grafana los lee a través de la API SQL de Analytics Engine
con el plugin de ClickHouse de Altinity (`vertamedia-clickhouse-datasource`),
como recomienda Cloudflare.

| Archivo | Para qué |
|---|---|
| `provisioning/datasources/blog-analytics.yaml` | Fuente de datos (uid `blog-analytics`), lee `CF_ACCOUNT_ID` y `CF_ANALYTICS_TOKEN` del entorno |
| `provisioning/dashboards/blog.yaml` | Carga los paneles de `/etc/grafana/dashboards/blog` |
| `dashboards/blog.json` | El panel, generado por `generate_dashboard.py` |

## Instalación en el servidor (`~/monitoring`)

Ya está hecho en el servidor de casa; esto es lo que se configuró:

1. `compose.yml`, servicio `grafana`:
   - `GF_PLUGINS_PREINSTALL_SYNC: vertamedia-clickhouse-datasource@3.5.0`
   - `env_file: .env` (opcional)
   - montajes de solo lectura de `./grafana/provisioning/datasources`,
     `./grafana/provisioning/dashboards` y `./grafana/dashboards/blog`
2. Copias de estos archivos en `~/monitoring/grafana/`.
3. `~/monitoring/.env` (permisos 600) con:
   ```dotenv
   CF_ACCOUNT_ID=<Account ID de Cloudflare>
   CF_ANALYTICS_TOKEN=<token con Account → Account Analytics → Read>
   ```

Después de rellenar o cambiar `.env`:

```bash
cd ~/monitoring && docker compose up -d grafana
```

El token se crea en Cloudflare → **My Profile → API Tokens → Create Token →
Custom token**, con el permiso **Account · Account Analytics · Read** para tu
cuenta. El Account ID aparece en la página principal de la cuenta (Workers &
Pages → Account details).

Para comprobar el token sin Grafana:

```bash
source ~/monitoring/.env
curl -s "https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/analytics_engine/sql" \
  -H "Authorization: Bearer $CF_ANALYTICS_TOKEN" \
  --data "SELECT blob1 AS event, SUM(_sample_interval) AS n FROM blog_analytics WHERE timestamp > NOW() - INTERVAL '1' DAY GROUP BY event"
```

## Cambiar el panel

1. Edita `generate_dashboard.py` y ejecuta
   `python3 analytics/grafana/generate_dashboard.py`.
2. Copia el resultado al servidor:
   `cp analytics/grafana/dashboards/blog.json ~/monitoring/grafana/dashboards/blog/`
   (Grafana lo recarga solo en unos segundos).

Las consultas usan el dialecto SQL de Analytics Engine, un subconjunto de
ClickHouse: sin `concat`/`toString` ni alias entre comillas, una sola tabla y
sin `JOIN`. Cuenta siempre con `SUM(_sample_interval)` en lugar de `count()`
para respetar el muestreo. El significado de cada columna (`blob1`…`blob14`,
`double1`…`double3`) está en [`worker/collect.ts`](../../worker/collect.ts).

## Qué muestra

- **Resumen:** páginas vistas, visitas (entradas desde fuera del blog),
  visitantes únicos (por día), páginas por visita, tiempo medio con la página
  visible y % de lecturas de artículos que llegan al final.
- **Tráfico** por hora, **páginas más vistas** con tiempo medio y lectura al
  50 % / 100 %, **páginas de entrada**, **profundidad de lectura** e **idioma**.
- **De dónde llegan:** referrers, campañas UTM (`?utm_source=…`) y países.
- **Dispositivos:** tipo, navegador y sistema operativo.
- **Interacción:** eventos en el tiempo y detalle (`share`, `follow`,
  `language`, `promo`, `social`, `outbound`, `code_copy`, `rss_copy`,
  `rss_xml`).

Analytics Engine guarda 90 días, así que los rangos más largos salen vacíos.
