const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate",
    "X-Content-Type-Options": "nosniff"
};

const json = (data, status = 200) =>
    new Response(JSON.stringify(data), {
        status,
        headers
    });

const isEmpty = value =>
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "");

// Normalizar espacios y mayúsculas.
const normalizeText = value =>
    String(value ?? "")
        .normalize("NFC")
        .trim()
        .replace(/\s+/g, " ")
        .toLocaleUpperCase("es");

export default {
    async fetch(request, env) {
        const path = new URL(request.url).pathname;

        // =====================================================
        // SERVIR EL DASHBOARD
        // =====================================================
        if (path !== "/api/datos" && path !== "/api/arcgis") {
            return env.ASSETS.fetch(request);
        }

        if (request.method !== "GET") {
            return json({
                error: "Método no permitido"
            }, 405);
        }

        const arcgis = path === "/api/arcgis";

        const secret = arcgis
            ? "ARCGIS_API_URL"
            : "DROPBOX_JSON_URL";

        if (!env[secret]?.trim()) {
            return json({
                error: `Falta configurar ${secret}`
            }, 500);
        }

        try {
            const upstream = await fetch(
                env[secret].trim(),
                {
                    method: "GET",
                    redirect: "follow",
                    headers: {
                        Accept: "application/json,text/plain,*/*"
                    },
                    signal: AbortSignal.timeout(60000)
                }
            );

            if (!upstream.ok) {
                return json({
                    error: "El origen respondió con error",
                    status: upstream.status
                }, 502);
            }

            let data;

            try {
                data = await upstream.json();
            } catch {
                return json({
                    error: "El origen no devolvió un JSON válido"
                }, 502);
            }

            // =====================================================
            // TABLERO ACTUAL DESDE DROPBOX
            // =====================================================
            if (!arcgis) {
                if (!data || !Array.isArray(data.registros)) {
                    return json({
                        error: "El archivo JSON no contiene registros[]"
                    }, 502);
                }

                return json(data);
            }

            // =====================================================
            // VALIDAR RESPUESTA ARCGIS
            // =====================================================
            if (
                !data ||
                !Array.isArray(data.body) ||
                data.body.some(row =>
                    !row ||
                    typeof row !== "object" ||
                    !("mcs_ha" in row)
                )
            ) {
                return json({
                    error: "ArcGIS no contiene la estructura body[] con mcs_ha esperada"
                }, 502);
            }

            // =====================================================
            // FILTRAR MCS_HA VACÍOS Y QUITAR DUPLICADOS
            //
            // Una fila por:
            // FARMGDB + CMPT + ESTADO
            //
            // Si cambia CMPT o ESTADO, conservar otra fila.
            // Los valores 0 no se consideran vacíos.
            // =====================================================
            const unicos = new Map();

            for (const row of data.body) {
                if (!isEmpty(row.mcs_ha)) continue;

                const registro = {
                    FARMGDB: normalizeText(row.FARMGDB),
                    cmpt: normalizeText(row.cmpt),
                    ESTADO: normalizeText(row.ESTADO),
                    mcs_ha: null
                };

                const clave = JSON.stringify([
                    registro.FARMGDB,
                    registro.cmpt,
                    registro.ESTADO
                ]);

                if (!unicos.has(clave)) {
                    unicos.set(clave, registro);
                }
            }

            const registros = [...unicos.values()];

            registros.sort((a, b) =>
                a.FARMGDB.localeCompare(b.FARMGDB, "es") ||
                a.cmpt.localeCompare(
                    b.cmpt,
                    "es",
                    { numeric: true }
                ) ||
                a.ESTADO.localeCompare(b.ESTADO, "es")
            );

            return json({
                actualizado: new Date().toISOString(),
                cantidadRegistros: registros.length,
                registros
            });

        } catch {
            return json({
                error: "No fue posible obtener los datos del origen"
            }, 502);
        }
    }
};
