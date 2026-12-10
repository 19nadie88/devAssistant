import OpenAI from "openai";
import config from "../config.js";
import { EMBEDDING_DIMENSIONS } from "./vector-store.js";

export async function generateEmbedding(text: string): Promise<number[]> {
    const [embedding] = await generateEmbeddings([text]);
    return embedding!;
}

export async function generateEmbeddings(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    if (!config.openaiApiKey.trim()) throw new Error("OPENAI_API_KEY es necesaria para generar embeddings.");

    const client = new OpenAI({ apiKey: config.openaiApiKey });
    const response = await client.embeddings.create({
        model: config.openaiEmbeddingModel,
        input: texts,
        dimensions: EMBEDDING_DIMENSIONS,
    });

    const results = new Map<number, number[]>();
    for (const { index, embedding } of response.data) {
        if (!Number.isInteger(index) || index < 0 || index >= texts.length || results.has(index) ||
            embedding.length !== EMBEDDING_DIMENSIONS || embedding.some(value => !Number.isFinite(value))) {
            throw new Error("El proveedor devolvió un embedding inválido.");
        }
        results.set(index, embedding);
    }
    if (results.size !== texts.length) throw new Error("El proveedor devolvió un lote de embeddings incompleto.");
    return texts.map((_, index) => results.get(index)!);
}
