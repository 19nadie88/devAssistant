import { pathToFileURL } from "node:url";
import config from "../config.js";
import { processDirectory } from "./chunker.js";
import { generateEmbeddings } from "./embeddings.js";
import { VectorStore } from "./vector-store.js";

export async function runIngest(docsPath: string = config.docsPath): Promise<void> {
    const chunks = await processDirectory(docsPath);
    if (chunks.length === 0) {
        console.log("No se encontraron archivos Markdown con contenido.");
        return;
    }

    const embeddings: number[][] = [];
    const batchSize = 64;
    for (let start = 0; start < chunks.length; start += batchSize) {
        const batch = chunks.slice(start, start + batchSize);
        embeddings.push(...await generateEmbeddings(batch.map(chunk => chunk.content)));
    }

    const store = new VectorStore(config.dbPath);
    try {
        store.replaceAll(chunks, embeddings);
        console.log(`${chunks.length} chunks almacenados en el índice.`);
    } finally {
        store.close();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    runIngest(process.argv[2]).catch(() => {
        console.error("La ingestión falló. Comprueba el directorio, el proveedor de embeddings y la base de datos.");
        process.exitCode = 1;
    });
}
