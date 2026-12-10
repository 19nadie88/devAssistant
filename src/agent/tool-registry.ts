import { randomUUID } from "node:crypto";
import { resolveWorkspacePath } from "../security/workspace-files.js";
import * as fs from "fs/promises";
import * as path from "path";
import { ToolDefinition } from "../types.js";
import { retrieveContext } from "../rag/retriever.js";
import { TOOL_DEFINITIONS } from "../tools/definitions.js";
import { executeTool } from "../tools/executor.js";

// === Definiciones de las 2 tools nuevas ===

const SEARCH_DOCS_TOOL: ToolDefinition = {
    name: "search_docs",
    description:
        "Busca información en la documentación ingestada usando búsqueda semántica. " +
        "Úsala cuando el usuario pregunta sobre cómo usar una API, conceptos del sistema, " +
        "o cualquier información que podría estar en los docs técnicos del proyecto. " +
        "Requiere que los documentos estén cargados con el comando /ingest. " +
        "Retorna los fragmentos más relevantes con su fuente y sección.",
    input_schema: {
        type: "object",
        properties: {
            query: {
                type: "string",
                description: "La pregunta o tema a buscar en la documentación.",
            },
            top_k: {
                type: "integer",
                description:
                    "Número de fragmentos a recuperar (entre 1 y 10; por defecto, RAG_TOP_K).",
            },
        },
        required: ["query"],
    },
};
const CREATE_ISSUE_TOOL: ToolDefinition = {
    name: "create_issue",
    description:
        "Crea un issue o tarea en el directorio ./issues/ del proyecto. " +
        "Úsala cuando el usuario quiera reportar un bug, registrar una mejora, " +
        "o crear una tarea de seguimiento. " +
        "Los issues se guardan como archivos Markdown con un identificador único.",
    input_schema: {
        type: "object",
        properties: {
            title: {
                type: "string",
                description: "Título conciso del issue.",
            },
            description: {
                type: "string",
                description: "Descripción detallada del problema o tarea.",
            },
            labels: {
                type: "array",
                items: { type: "string" },
                description:
                    "Etiquetas opcionales (ej: ['bug', 'enhancement', 'documentation']).",
            },
            priority: {
                type: "string",
                enum: ["low", "medium", "high"],
                description: "Prioridad del issue (default: medium).",
            },
        },
        required: ["title", "description"],
    },
};

async function executeSearchDocs(params: {
    query: string,
    top_k?: number
}): Promise<string> {
    try {
        const chunks = await retrieveContext(params.query, params.top_k);
        if (chunks.length === 0) {
            return (
                "No se encontraron documentos relevantes para esta consulta. " +
                "Asegúrate de ingestar la documentación con /ingest"
            );
        }
        const results = chunks.map((chunk) => {
            const source = chunk.metadata.source;
            const section = chunk.metadata.heading;
            return `Fuente: ${source} | Sección: ${section} | Distancia L2: ${chunk.distance.toFixed(4)}\n${chunk.content}`
        }).join("\n\n---\n\n");
        return `Se encontraron ${chunks.length} fragmentos relevantes:\n\n${results}`;
    } catch {
        throw new Error("No se pudo buscar en la documentación.");
    }
}

async function executeCreateIssue(params: {
    title: string,
    description: string,
    labels?: string[],
    priority?: string
}): Promise<string> {
    try {
        try {
            await fs.mkdir(path.join(process.cwd(), "issues"), { mode: 0o700 });
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
        const issuesDir = await resolveWorkspacePath("issues");
        const id = randomUUID();
        const fileName = `Issue-${id}.md`;
        const date = new Date().toISOString().slice(0, 10);
        const title = params.title.replace(/[\x00-\x1F\x7F-\x9F]/g, " ");
        const content = [
            `# Issue ${id}: ${title}`, "", "## Metadata", "",
            `- **Fecha:** ${date}`,
            `- **Prioridad:** ${params.priority ?? "medium"}`,
            `- **Etiquetas:** ${params.labels?.join(", ") || "Sin etiquetas"}`,
            "- **Estado:** abierto", "", "## Descripción", "", params.description, "",
        ].join("\n");

        await fs.writeFile(path.join(issuesDir, fileName), content, { encoding: "utf8", flag: "wx", mode: 0o600 });
        return `Issue creado: issues/${fileName}`;
    } catch {
        throw new Error("No se pudo crear el issue en el directorio autorizado.");
    }
}


export const ALL_TOOL_DEFINITIONS: ToolDefinition[] = [
    ...TOOL_DEFINITIONS,
    SEARCH_DOCS_TOOL,
    CREATE_ISSUE_TOOL
]

export async function executeAnyTool(
    name: string,
    params: Record<string, unknown>
): Promise<string> {
    switch (name) {
        case 'list_files':
        case 'read_file':
        case 'search_code':
            return executeTool(name, params)
        case "search_docs": {
            const { query, top_k } = params;
            if (typeof query !== "string" || !query.trim() || query.length > 8000 ||
                (top_k !== undefined && (typeof top_k !== "number" || !Number.isInteger(top_k) || top_k < 1 || top_k > 10))) {
                throw new Error("Query o top_k inválidos.");
            }
            return executeSearchDocs({ query, top_k });
        }
        case "create_issue": {
            const { title, description, labels, priority } = params;
            if (typeof title !== "string" || !title.trim() || title.length > 200 ||
                typeof description !== "string" || !description.trim() || description.length > 8000 ||
                (labels !== undefined && (!Array.isArray(labels) || labels.length > 20 ||
                    labels.some(label => typeof label !== "string" || label.length > 60 || /[\x00-\x1F\x7F-\x9F]/.test(label)))) ||
                (priority !== undefined && priority !== "low" && priority !== "medium" && priority !== "high")) {
                throw new Error("Datos del issue inválidos.");
            }
            return executeCreateIssue({ title, description, labels, priority });
        }
        default:
            throw new Error("Herramienta desconocida.");
    }
}
