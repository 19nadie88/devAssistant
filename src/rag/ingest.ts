import * as fs from "fs/promises";
import * as path from "path";
import config from "../config.js";
import { processDirectory } from "./chunker.js";
import { generateEmbeddings } from "./embeddings.js";
import { VectorStore } from "./vector-store.js";

const PREVIEW_JSON = path.join(path.dirname(config.dbPath), "chunks-review.json");

export async function runIngest(docsPath: string = config.docsPath): Promise<void> {
    console.log("Iniciando ingestión de docs...");
    console.log(`Directorio ${docsPath}`);
    console.log("");

    const chunks = await processDirectory(docsPath);
    if (chunks.length === 0) {
        console.log("No se encuentran archivos .md en el directorio");
    }

    console.log(`Total de chunks generados ${chunks.length}`);
    console.log(`Generando embeddings para ${chunks.length} chunks...`);

    const text = chunks.map(chunk => chunk.content);
    const embeddings = await generateEmbeddings(text);
    const dimensions = embeddings[0]?.length ?? 0;

    console.log(`Embeddings generados ${dimensions} dimesiones c/u`);
    const preview = chunks.map((chunk, i) => ({
        id: chunk.id,
        content: chunk.content.slice(0, 200) + (chunk.content.length > 200 ? "..." : ""),
        metadata: chunk.metadata,
        embeddingsPreview: ((embeddings[i]) ?? []).slice(0, 5),
        embeddingsDims: embeddings[i] ?? 0,
    }))
    await fs.mkdir(path.dirname(PREVIEW_JSON), { recursive: true });
    await fs.writeFile(PREVIEW_JSON, JSON.stringify(preview, null, 2), "utf-8");

    console.log(`\nGuardando en Vector Store SQLite: ${config.dbPath}`);

    const store = new VectorStore(config.dbPath);
    store.clear();
    for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const embedding = embeddings[i];
        if (chunk && embedding) {
            store.insert(chunk, embedding);
        }
    }
    console.log(`Vector store guardado ${store.size} chunks en ${config.dbPath}`);
    console.log(`\nTotal: ${chunks.length} chunks procesados`);
    console.log(`\nPreview en ${PREVIEW_JSON}`);
    console.log(`\nIngestión completa`);

}
runIngest().catch((error: Error) => console.log(`Error durante la ingestión ${error.message}`));