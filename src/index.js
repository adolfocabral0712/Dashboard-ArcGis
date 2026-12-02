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

export default {
    async fetch(request, env) {
        const path = new URL(request.url).pathname;

        // =====================================================
        // SERVIR EL DASHBOARD Y LOS ARCHIVOS ESTÁTICOS
        // =====================================================
        if (path !== "/api/datos" && path !== "/api/arcgis") {
            return env.ASSETS.fetch(request);
        }

        if (request.method !== "GET") {
            return json({
                error: "Método no permitido"
            }, 405);
        }

        // =====================================================
        // SELECCIONAR EL SECRET SEGÚN LA RUTA
        //
        // /api/datos  -> DROPBOX_JSON_URL
        // /api/arcgis -> ARCGIS_API_URL
        // =====================================================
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
            // DATOS DEL TABLERO ACTUAL DESDE DROPBOX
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
            // VALIDAR RESPUESTA DE ARCGIS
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
            // SOLO LOS REGISTROS CON MCS_HA VACÍO
            //
            // Se incluyen:
            // null, undefined, "" y espacios.
            //
            // No se incluyen:
            // 0 ni "0".
            // =====================================================
            const registros = data.body
                .filter(row => isEmpty(row.mcs_ha))
                .map(row => ({
                    FARMGDB: row.FARMGDB ?? "",
                    cmpt: row.cmpt ?? "",
                    ESTADO: row.ESTADO ?? "",
                    mcs_ha: null
                }));

            return json({
                actualizado: new Date().toISOString(),
                cantidadRegistros: registros.length,
                registros
            });

        } catch {
            // No devolver el enlace secreto en los errores.
            return json({
                error: "No fue posible obtener los datos del origen"
            }, 502);
        }
    }
};
