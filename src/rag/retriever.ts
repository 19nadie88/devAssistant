import config from "../config.js";
import { containsSensitiveText, isAllowedName } from "../security/workspace-files.js";
import type { RetrievedChunk } from "../types.js";
import { generateEmbedding } from "./embeddings.js";
import { VectorStore } from "./vector-store.js";

export async function retrieveContext(query: string, topK: number = config.ragTopK): Promise<RetrievedChunk[]> {
    if (!query.trim() || query.length > 8000 || !Number.isInteger(topK) || topK < 1 || topK > 10) {
        throw new Error("Consulta o número de resultados inválidos.");
    }
    const store = new VectorStore(config.dbPath);
    try {
        if (store.size === 0) return [];
        const queryVector = await generateEmbedding(query);
        return store.search(queryVector, topK)
            .filter(({ chunk }) => isAllowedName(chunk.metadata.source) &&
                !containsSensitiveText(chunk.content) && !containsSensitiveText(chunk.metadata.heading))
            .map(({ chunk, distance }) => ({ ...chunk, distance }));
    } finally {
        store.close();
    }
}
