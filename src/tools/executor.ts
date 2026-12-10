import * as fs from 'fs/promises';
import * as path from 'path';

import { isAllowedName, readWorkspaceText, resolveWorkspacePath } from "../security/workspace-files.js";

const MAX_FILE_SIZE = 50_000;
const MAX_SEARCH_RESULTS = 20;
const CONTEXT_LINES = 2;
const MAX_SCANNED_ENTRIES = 2000;
const MAX_LIST_CHARS = 30_000;
const MAX_CONTEXT_LINE_CHARS = 500;

async function collectFiles(dirPath: string, extension?: string): Promise<string[]> {
    const results: string[] = [];

    const pending = [dirPath];
    let visited = 0;
    while (pending.length && visited < MAX_SCANNED_ENTRIES) {
        const directory = pending.pop()!;
        const safeDirectory = await resolveWorkspacePath(directory);
        const handle = await fs.opendir(safeDirectory);
        for await (const entry of handle) {
            if (++visited > MAX_SCANNED_ENTRIES) break;
            if (!isAllowedName(entry.name)) continue;
            const fullPath = path.join(safeDirectory, entry.name);
            if (entry.isDirectory()) pending.push(fullPath);
            else if (entry.isFile() && (!extension || entry.name.endsWith(extension))) results.push(fullPath);
        }
    }
    return results.sort();
}

async function executeListFiles(params: {
    path: string,
    extension?: string
}): Promise<string> {
    const securePath = await resolveWorkspacePath(params.path);
    const files = await collectFiles(securePath, params.extension);
    if (files.length === 0) return "No se encontraron archivos.";
    const output = files.map(file => path.relative(process.cwd(), file)).join("\n");
    if (output.length <= MAX_LIST_CHARS) return output;
    return output.slice(0, output.lastIndexOf("\n", MAX_LIST_CHARS)) + "\n[Lista truncada]";
}

async function executeSearchCode(params: {
    pattern: string,
    path?: string,
    extension?: string,
}): Promise<string> {
    const searchPath = params.path ?? ".";
    const securePath = await resolveWorkspacePath(searchPath);
    const files = await collectFiles(securePath, params.extension);

    const results: string[] = [];
    let totalMatches = 0;

    for (const file of files) {
        if (totalMatches >= MAX_SEARCH_RESULTS) break;

        let content: string;

        try {
            content = await readWorkspaceText(file, MAX_FILE_SIZE);
        } catch {
            continue;
        }

        const lines = content.split("\n");
        const relativePath = path.relative(process.cwd(), file);

        for (let i = 0; i < lines.length; i++) {
            if (totalMatches >= MAX_SEARCH_RESULTS) break;

            const line = lines[i] ?? "";

            if (!line.includes(params.pattern)) continue;

            totalMatches++;

            const contextBlock: string[] = [];

            const startLine = Math.max(0, i - CONTEXT_LINES);
            const endLine = Math.min(lines.length - 1, i + CONTEXT_LINES);

            for (let j = startLine; j <= endLine; j++) {
                const fullLine = lines[j] ?? "";
                const contextLine = fullLine.length <= MAX_CONTEXT_LINE_CHARS
                    ? fullLine
                    : fullLine.slice(0, MAX_CONTEXT_LINE_CHARS) + "…";
                const lineNumber = j + 1;
                const prefix = j === i ? ">" : " ";
                contextBlock.push(`${prefix} ${relativePath}: ${lineNumber}: ${contextLine}`);
            }

            results.push(contextBlock.join("\n"));
        }
    }

    if (results.length === 0) {
        return `Sin coincidencias para ${params.pattern}`;
    }

    const header = totalMatches >= MAX_SEARCH_RESULTS ? `Coincidencias: ${MAX_SEARCH_RESULTS}` : `Coincidencias: ${totalMatches}`;

    return header + "\n" + results.join("\n\n");
}

export async function executeTool(name: string, params: Record<string, unknown>): Promise<string> {
    try {
        return await dispatchTool(name, params);
    } catch (error) {
        if (error instanceof Error && !("code" in error)) throw error;
        throw new Error("No se pudo acceder a la ruta solicitada.");
    }
}

async function dispatchTool(name: string, params: Record<string, unknown>): Promise<string> {
    switch (name) {
        case "list_files": {
            const p = params as { path?: unknown, extension?: unknown };
            if (typeof p.path !== "string") {
                throw new Error("El parámetro 'path' es requerido y debe ser string");
            }
            return executeListFiles({ path: p.path, extension: typeof p.extension === "string" ? p.extension : undefined });
        }
        case "read_file": {
            const p = params as { file_path?: unknown };
            if (typeof p.file_path !== "string") {
                throw new Error("El parámetro 'file_path' es requerido y debe ser string");
            }
            return readWorkspaceText(p.file_path, MAX_FILE_SIZE);
        }
        case "search_code": {
            const p = params as { pattern: unknown, path?: unknown, extension?: unknown };
            if (typeof p.pattern !== "string" || p.pattern.length === 0) {
                throw new Error("El parámetro 'pattern' es requerido y debe ser string");
            }
            return executeSearchCode({
                pattern: p.pattern,
                path: typeof p.path === "string" ? p.path : undefined,
                extension: typeof p.extension === "string" ? p.extension : undefined
            });
        }
        default:
            throw new Error("Herramienta desconocida. Herramientas disponibles: list_files, read_file, search_code.");
    }
}