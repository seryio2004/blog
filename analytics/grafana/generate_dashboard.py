"""Builds dashboards/blog.json, the Grafana dashboard of the blog analytics.

Edit the panels here and run `python3 analytics/grafana/generate_dashboard.py`.
Queries use the Workers Analytics Engine SQL dialect (a ClickHouse subset:
no concat/toString, no quoted aliases) and the column layout documented in
worker/collect.ts. Counts use SUM(_sample_interval) to account for sampling.
"""
import json, sys
from pathlib import Path

DS = {"type": "vertamedia-clickhouse-datasource", "uid": "blog-analytics"}
T = "blog_analytics"
PV = "blob1 = 'pageview'"

def target(sql, fmt="table", ref="A"):
    return {"refId": ref, "datasource": DS, "query": " ".join(sql.split()), "rawQuery": True,
            "format": fmt, "dateTimeColDataType": "timestamp", "dateTimeType": "DATETIME",
            "table": T, "database": "", "intervalFactor": 1, "round": "0s", "extrapolate": False, "skip_comments": True}

panels = []
pid = [0]
def add(p):
    pid[0] += 1; p["id"] = pid[0]; p.setdefault("datasource", DS); panels.append(p); return p

def row(title, y):
    pid[0] += 1
    panels.append({"type": "row", "title": title, "id": pid[0], "collapsed": False, "gridPos": {"x": 0, "y": y, "w": 24, "h": 1}, "panels": []})

def stat(title, sql, x, y, w=4, unit="short", desc="", decimals=None):
    fc = {"defaults": {"unit": unit, "color": {"mode": "fixed", "fixedColor": "#e95420"}}, "overrides": []}
    if decimals is not None: fc["defaults"]["decimals"] = decimals
    add({"type": "stat", "title": title, "description": desc, "gridPos": {"x": x, "y": y, "w": w, "h": 4},
         "targets": [target(sql)], "fieldConfig": fc,
         "options": {"reduceOptions": {"calcs": ["lastNotNull"], "fields": "", "values": False}, "colorMode": "value",
                     "graphMode": "none", "textMode": "value", "justifyMode": "center", "orientation": "auto"}})

def table(title, sql, x, y, w, h, desc="", overrides=None, sort=None):
    add({"type": "table", "title": title, "description": desc, "gridPos": {"x": x, "y": y, "w": w, "h": h},
         "targets": [target(sql)],
         "fieldConfig": {"defaults": {"custom": {"align": "auto", "cellOptions": {"type": "auto"}}}, "overrides": overrides or []},
         "options": {"showHeader": True, "cellHeight": "sm", "footer": {"show": False}, "sortBy": sort or []}})

def bars(title, sql, x, y, w, h, desc=""):
    add({"type": "barchart", "title": title, "description": desc, "gridPos": {"x": x, "y": y, "w": w, "h": h},
         "targets": [target(sql)],
         "fieldConfig": {"defaults": {"color": {"mode": "fixed", "fixedColor": "#e95420"}, "custom": {"fillOpacity": 80, "lineWidth": 0}}, "overrides": []},
         "options": {"orientation": "horizontal", "showValue": "auto", "legend": {"showLegend": False, "displayMode": "list", "placement": "bottom"},
                     "xTickLabelMaxLength": 40, "barWidth": 0.8, "groupWidth": 0.7, "tooltip": {"mode": "single"}}})

def pie(title, sql, x, y, w, h):
    add({"type": "piechart", "title": title, "gridPos": {"x": x, "y": y, "w": w, "h": h},
         "targets": [target(sql)],
         "fieldConfig": {"defaults": {"color": {"mode": "palette-classic"}}, "overrides": []},
         "options": {"reduceOptions": {"calcs": ["lastNotNull"], "fields": "", "values": True}, "pieType": "donut",
                     "legend": {"showLegend": True, "displayMode": "table", "placement": "right", "values": ["value", "percent"]},
                     "tooltip": {"mode": "single"}}})

def series(title, targets, x, y, w, h, desc="", unit="short", draw="bars", overrides=None, interval="1h"):
    add({"type": "timeseries", "title": title, "description": desc, "gridPos": {"x": x, "y": y, "w": w, "h": h}, "interval": interval,
         "targets": targets,
         "fieldConfig": {"defaults": {"unit": unit, "color": {"mode": "palette-classic"},
                                      "custom": {"drawStyle": draw, "fillOpacity": 60 if draw == "bars" else 15, "lineWidth": 1 if draw == "bars" else 2,
                                                 "barAlignment": 0, "showPoints": "never", "spanNulls": False, "stacking": {"mode": "none"}}}, "overrides": overrides or []},
         "options": {"legend": {"showLegend": True, "displayMode": "list", "placement": "bottom"}, "tooltip": {"mode": "multi"}}})

def rename(field, name, unit=None, decimals=None):
    props = [{"id": "displayName", "value": name}]
    if unit: props.append({"id": "unit", "value": unit})
    if decimals is not None: props.append({"id": "decimals", "value": decimals})
    return {"matcher": {"id": "byName", "options": field}, "properties": props}

# --- Resumen -------------------------------------------------------------
y = 0
row("Resumen del periodo", y); y += 1
stat("Páginas vistas", f"SELECT SUM(_sample_interval) AS pageviews FROM {T} WHERE $timeFilter AND {PV}", 0, y)
stat("Visitas", f"SELECT SUM(_sample_interval * double3) AS visits FROM {T} WHERE $timeFilter AND {PV}", 4, y,
     desc="Entradas al blog: cargas de página que no vienen del propio blog.")
stat("Visitantes únicos", f"SELECT count(DISTINCT blob9) AS visitors FROM {T} WHERE $timeFilter AND {PV} AND blob9 != ''", 8, y,
     desc="Identificador anónimo que cambia cada día (UTC): en periodos de varios días es la suma de visitantes únicos diarios.")
stat("Páginas por visita", f"SELECT SUM(_sample_interval) / SUM(_sample_interval * double3) AS pages_per_visit FROM {T} WHERE $timeFilter AND {PV}", 12, y, decimals=2)
stat("Tiempo medio por página", f"SELECT sumIf(_sample_interval * double2, blob1 = 'engaged') / sumIf(_sample_interval, blob1 = 'pageview') AS seconds FROM {T} WHERE $timeFilter", 16, y,
     unit="s", decimals=0, desc="Segundos con la pestaña visible, divididos entre las páginas vistas.")
stat("Leen hasta el final", f"SELECT sumIf(_sample_interval, blob1 = 'read' AND double2 = 100) / sumIf(_sample_interval, blob1 = 'pageview' AND blob2 LIKE '%/posts/%') AS ratio FROM {T} WHERE $timeFilter", 20, y,
     unit="percentunit", decimals=0, desc="Lecturas al 100 % entre páginas vistas de artículos.")
y += 4

series("Tráfico", [
    target(f"SELECT $timeSeries AS t, SUM(_sample_interval) AS pageviews FROM {T} WHERE $timeFilter AND {PV} GROUP BY t ORDER BY t", "time_series", "A"),
    target(f"SELECT $timeSeries AS t, SUM(_sample_interval * double3) AS visits FROM {T} WHERE $timeFilter AND {PV} GROUP BY t ORDER BY t", "time_series", "B"),
    target(f"SELECT $timeSeries AS t, count(DISTINCT blob9) AS visitors FROM {T} WHERE $timeFilter AND {PV} AND blob9 != '' GROUP BY t ORDER BY t", "time_series", "C"),
], 0, y, 24, 8, draw="line", overrides=[rename("pageviews", "Páginas vistas"), rename("visits", "Visitas"), rename("visitors", "Visitantes")])
y += 8

# --- Contenido -----------------------------------------------------------
row("Contenido", y); y += 1
table("Páginas más vistas",
      f"""SELECT blob2 AS page,
          sumIf(_sample_interval, blob1 = 'pageview') AS views,
          count(DISTINCT blob9) AS visitors,
          sumIf(_sample_interval * double2, blob1 = 'engaged') / sumIf(_sample_interval, blob1 = 'pageview') AS avg_seconds,
          sumIf(_sample_interval, blob1 = 'read' AND double2 = 50) / sumIf(_sample_interval, blob1 = 'pageview') AS read_50,
          sumIf(_sample_interval, blob1 = 'read' AND double2 = 100) / sumIf(_sample_interval, blob1 = 'pageview') AS read_100
        FROM {T} WHERE $timeFilter AND blob1 IN ('pageview', 'engaged', 'read')
        GROUP BY page HAVING views > 0 ORDER BY views DESC LIMIT 50""",
      0, y, 16, 12, desc="Lectura: % de páginas vistas que llegan a la mitad y al final del artículo.",
      overrides=[rename("page", "Página"), rename("views", "Vistas"), rename("visitors", "Visitantes"),
                 rename("avg_seconds", "Tiempo medio", "s", 0), rename("read_50", "Lee 50 %", "percentunit", 0), rename("read_100", "Lee 100 %", "percentunit", 0)])
table("Páginas de entrada",
      f"SELECT blob2 AS page, SUM(_sample_interval * double3) AS visits FROM {T} WHERE $timeFilter AND {PV} AND double3 = 1 GROUP BY page ORDER BY visits DESC LIMIT 25",
      16, y, 8, 12, desc="Dónde empiezan las visitas.", overrides=[rename("page", "Página"), rename("visits", "Visitas")])
y += 12
add({"type": "timeseries", "title": "Profundidad de lectura", "description": "Lecturas de artículos que llegan al 25, 50, 75 y 100 %.",
     "gridPos": {"x": 0, "y": y, "w": 12, "h": 8}, "interval": "1d",
     "targets": [target(f"""SELECT $timeSeries AS t,
          sumIf(_sample_interval, double2 = 25) AS read_25, sumIf(_sample_interval, double2 = 50) AS read_50,
          sumIf(_sample_interval, double2 = 75) AS read_75, sumIf(_sample_interval, double2 = 100) AS read_100
        FROM {T} WHERE $timeFilter AND blob1 = 'read' GROUP BY t ORDER BY t""", "time_series")],
     "fieldConfig": {"defaults": {"color": {"mode": "palette-classic"}, "custom": {"drawStyle": "line", "lineWidth": 2, "fillOpacity": 10, "showPoints": "never"}},
                     "overrides": [rename("read_25", "25 %"), rename("read_50", "50 %"), rename("read_75", "75 %"), rename("read_100", "100 %")]},
     "options": {"legend": {"showLegend": True, "displayMode": "list", "placement": "bottom"}, "tooltip": {"mode": "multi"}}})
pie("Idioma", f"SELECT blob3 AS locale, SUM(_sample_interval) AS views FROM {T} WHERE $timeFilter AND {PV} GROUP BY locale ORDER BY views DESC", 12, y, 12, 8)
y += 8

# --- Adquisición ---------------------------------------------------------
row("De dónde llegan", y); y += 1
table("Referrers", f"SELECT blob4 AS referrer, SUM(_sample_interval * double3) AS visits FROM {T} WHERE $timeFilter AND {PV} AND double3 = 1 AND blob4 != '' GROUP BY referrer ORDER BY visits DESC LIMIT 25",
      0, y, 8, 10, desc="Dominio desde el que se entra (sin incluir el tráfico directo).", overrides=[rename("referrer", "Origen"), rename("visits", "Visitas")])
table("Campañas (UTM)", f"SELECT blob10 AS source, blob11 AS medium, blob12 AS campaign, SUM(_sample_interval) AS views FROM {T} WHERE $timeFilter AND {PV} AND blob10 != '' GROUP BY source, medium, campaign ORDER BY views DESC LIMIT 25",
      8, y, 8, 10, desc="Enlaces con ?utm_source=… (o ?ref=…).", overrides=[rename("source", "Fuente"), rename("medium", "Medio"), rename("campaign", "Campaña"), rename("views", "Vistas")])
bars("Países", f"SELECT blob5 AS country, SUM(_sample_interval) AS views FROM {T} WHERE $timeFilter AND {PV} AND blob5 != '' GROUP BY country ORDER BY views DESC LIMIT 15", 16, y, 8, 10)
y += 10

# --- Audiencia -----------------------------------------------------------
row("Dispositivos", y); y += 1
pie("Dispositivo", f"SELECT blob6 AS device, SUM(_sample_interval) AS views FROM {T} WHERE $timeFilter AND {PV} GROUP BY device ORDER BY views DESC", 0, y, 8, 8)
pie("Navegador", f"SELECT blob7 AS browser, SUM(_sample_interval) AS views FROM {T} WHERE $timeFilter AND {PV} GROUP BY browser ORDER BY views DESC", 8, y, 8, 8)
pie("Sistema operativo", f"SELECT blob8 AS os, SUM(_sample_interval) AS views FROM {T} WHERE $timeFilter AND {PV} GROUP BY os ORDER BY views DESC", 16, y, 8, 8)
y += 8

# --- Interacción ---------------------------------------------------------
row("Interacción", y); y += 1
series("Eventos", [target(f"SELECT $timeSeries AS t, blob1 AS event, SUM(_sample_interval) AS events FROM {T} WHERE $timeFilter AND blob1 NOT IN ('pageview', 'engaged', 'read') GROUP BY t, event ORDER BY t", "time_series")],
       0, y, 12, 10, desc="Compartir, seguir, cambio de idioma, promociones, enlaces externos, copiar código…", interval="1d")
table("Detalle de eventos", f"SELECT blob1 AS event, blob13 AS detail, SUM(_sample_interval) AS events, count(DISTINCT blob9) AS visitors FROM {T} WHERE $timeFilter AND blob1 NOT IN ('pageview', 'engaged', 'read') GROUP BY event, detail ORDER BY events DESC LIMIT 50",
      12, y, 12, 10, desc="share · follow (rss/email/x) · language · promo (tarjeta:enlace) · social · outbound · code_copy · rss_copy · rss_xml",
      overrides=[rename("event", "Evento"), rename("detail", "Detalle"), rename("events", "Veces"), rename("visitors", "Visitantes")])
y += 10

dashboard = {
    "uid": "blog-analytics",
    "title": "Blog · Continuous Disintegration",
    "description": "Visitas y eventos del blog desde Workers Analytics Engine (dataset blog_analytics). Generado desde el repo del blog: analytics/grafana.",
    "tags": ["blog", "cloudflare"],
    "timezone": "browser",
    "editable": True,
    "graphTooltip": 1,
    "time": {"from": "now-7d", "to": "now"},
    "refresh": "",
    "schemaVersion": 41,
    "version": 1,
    "templating": {"list": []},
    "annotations": {"list": []},
    "links": [{"title": "Blog", "type": "link", "url": "https://continuousdisintegration.com/", "targetBlank": True, "icon": "external link"}],
    "panels": panels,
}
out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).with_name("dashboards") / "blog.json"
out.write_text(json.dumps(dashboard, indent=2, ensure_ascii=False) + "\n")
print(len(panels), "panels")
