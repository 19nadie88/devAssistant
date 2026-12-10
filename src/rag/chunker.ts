import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isAllowedName, readWorkspaceText, resolveWorkspacePath } from "../security/workspace-files.js";
import type { Chunk } from "../types.js";

export const MAX_CHUNK_SIZE = 2000;
const OVERLAP_SIZE = 200;
const MAX_DOCUMENT_BYTES = 2_000_000;

export function chunkMarkdown(content: string, filePath: string): Chunk[] {
    const chunks: Chunk[] = [];
    const source = path.basename(filePath);
    const sections = content.split(/(?=^## )/m);

    for (const section of sections) {
        if (!section.trim()) continue;
        const heading = /^## [^\r\n]*/.exec(section)?.[0].trim() ?? "(Introducción)";
        let start = 0;
        let overlap = "";

        while (start < section.length) {
            const limit = MAX_CHUNK_SIZE - overlap.length;
            let end = Math.min(start + limit, section.length);
            if (end < section.length) {
                const paragraphEnd = section.lastIndexOf("\n\n", end - 2) + 2;
                if (paragraphEnd >= start + Math.floor(limit / 2)) end = paragraphEnd;
                // Keep UTF-16 surrogate pairs together.
                if (/[\uDC00-\uDFFF]/.test(section.charAt(end))) end--;
            }

            const freshText = section.slice(start, end);
            const text = overlap + freshText;
            const position = chunks.length;
            if (freshText.trim()) {
                chunks.push({
                    id: `${filePath}-${position}`,
                    content: text,
                    metadata: { source, heading, position, charCount: text.length }
                });
            }

            let overlapStart = Math.max(start, end - OVERLAP_SIZE);
            if (/[\uDC00-\uDFFF]/.test(section.charAt(overlapStart))) overlapStart++;
            overlap = section.slice(overlapStart, end);
            start = end;
        }
    }
    return chunks;
}

export async function processDirectory(dirPath: string): Promise<Chunk[]> {
    const directory = await resolveWorkspacePath(dirPath);
    const entries = await fs.readdir(directory, { withFileTypes: true });
    const chunks: Chunk[] = [];
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (!entry.isFile() || !isAllowedName(entry.name) || !entry.name.endsWith(".md")) continue;
        const file = path.join(directory, entry.name);
        const content = await readWorkspaceText(file, MAX_DOCUMENT_BYTES);
        for (const chunk of chunkMarkdown(content, entry.name)) chunks.push(chunk);
    }
    return chunks;
}
