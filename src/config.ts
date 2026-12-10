import { config as loadDotEnv } from 'dotenv';
import { AppConfig, ModelProvider } from './types.js';

const isTest = process.env.NODE_ENV === "test";
if (!isTest) loadDotEnv({ quiet: true });

function getRequiredEnvVar(name: string, defaultValue?: string): string {

    const value = process.env[name] ?? defaultValue;
    if (value === undefined) {
        throw new Error(`Variable de entorno requerida no encontrada: ${name}`)
    }
    return value;
}

export function validateProvider(provider: string): ModelProvider {
    if (provider === "anthropic") return provider;
    throw new Error("MODEL_PROVIDER solo admite anthropic.");
}

export function parseTopK(value: string): number {
    if (!/^(?:[1-9]|10)$/.test(value)) throw new Error("RAG_TOP_K debe ser un entero entre 1 y 10.");
    return Number(value);
}

function validateEmbeddingModel(model: string): string {
    if (model === "text-embedding-3-small" || model === "text-embedding-3-large") return model;
    throw new Error("OPENAI_EMBEDDING_MODEL debe ser text-embedding-3-small o text-embedding-3-large.");
}

const rawProvider = process.env["MODEL_PROVIDER"] ?? "anthropic";

export const config: AppConfig = {
    provider: validateProvider(rawProvider),
    anthropicApiKey: isTest ? "" : getRequiredEnvVar("ANTHROPIC_API_KEY", ""),
    openaiApiKey: isTest ? "" : getRequiredEnvVar("OPENAI_API_KEY", ""),
    anthropicModel: getRequiredEnvVar("ANTHROPIC_MODEL", "claude-sonnet-4-6"),
    openaiEmbeddingModel: validateEmbeddingModel(getRequiredEnvVar("OPENAI_EMBEDDING_MODEL", "text-embedding-3-small")),
    docsPath: getRequiredEnvVar("DOCS_PATH", "./docs/sample-project"),
    dbPath: getRequiredEnvVar("DB_PATH", "./data/vectors.db"),
    ragTopK: parseTopK(getRequiredEnvVar("RAG_TOP_K", "5")),
};

export function validateConfig(): void {
    if (!config.anthropicApiKey.trim()) {
        throw new Error("ANTHROPIC_API_KEY está vacía. Agrégala en tu archivo .env.");
    }

}

export default config;