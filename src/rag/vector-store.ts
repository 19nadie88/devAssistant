import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import * as path from "path";
import * as fs from "fs";
import type { Chunk, SearchResult } from "../types.js";

interface ChunkRow {
    id: string;
    content: string;
    source: string;
    heading: string;
    position: number;
    char_count: number;
}

interface SearchRow extends ChunkRow {
    distance: number;
}

export const EMBEDDING_DIMENSIONS = 1536;
// Bound the squared L2 sum for two vectors so it fits in float32.
const MAX_COORDINATE = Math.sqrt(3.4e38 / (4 * EMBEDDING_DIMENSIONS));

function serializeEmbedding(embedding: number[]): Buffer {
    if (embedding.length !== EMBEDDING_DIMENSIONS ||
        Array.from(embedding).some(value => !Number.isFinite(value) || Math.abs(value) > MAX_COORDINATE)) {
        throw new Error(`Se esperaba un embedding finito de ${EMBEDDING_DIMENSIONS} dimensiones con coordenadas seguras para L2.`);
    }
    const float32 = new Float32Array(embedding);
    return Buffer.from(float32.buffer);
}

export class VectorStore {
    private db: Database.Database;
    constructor(dbPath: string) {
        const dir = path.dirname(dbPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        this.db = new Database(dbPath);
        try {
            sqliteVec.load(this.db);
            this.db.pragma("journal_mode = WAL");
            this.db.pragma("synchronous = NORMAL");
            this.createTables();
        } catch (error) {
            this.db.close();
            throw error;
        }
    }

    private createTables(): void {
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS chunks(
            id TEXT PRIMARY KEY,
            content TEXT NOT NULL,
            source TEXT NOT NULL,
            heading TEXT NOT NULL,
            position INTEGER NOT NULL,
            char_count INTEGER NOT NULL
            )
        `);
        this.db.exec(`
            CREATE VIRTUAL TABLE IF NOT EXISTS chunk_embeddings USING vec0(
            chunk_id TEXT PARTITION KEY,
            embeddings float[${EMBEDDING_DIMENSIONS}] distance_metric=L2
            )
        `);
    }

    insert(chunk: Chunk, embedding: number[]): void {
        const vector = serializeEmbedding(embedding);
        this.db.transaction(() => {
            this.db.prepare("DELETE FROM chunk_embeddings WHERE chunk_id = ?").run(chunk.id);
            this.writeChunk(chunk, vector);
        })();
    }

    replaceAll(chunks: Chunk[], embeddings: number[][]): void {
        if (chunks.length !== embeddings.length || new Set(chunks.map(chunk => chunk.id)).size !== chunks.length) {
            throw new Error("Los chunks y embeddings deben corresponderse uno a uno.");
        }
        const vectors = embeddings.map(serializeEmbedding);
        this.db.transaction(() => {
            this.clear();
            chunks.forEach((chunk, index) => this.writeChunk(chunk, vectors[index]!));
        })();
    }

    private writeChunk(chunk: Chunk, embedding: Buffer): void {
        const insertChunk = this.db.prepare(`
            INSERT OR REPLACE INTO chunks
            (id,content,source,heading,position,char_count)
            VALUES(?,?,?,?,?,? )
            `);
        insertChunk.run(
            chunk.id,
            chunk.content,
            chunk.metadata.source,
            chunk.metadata.heading,
            chunk.metadata.position,
            chunk.metadata.charCount
        )

        const insertEmbedding = this.db.prepare(`
            INSERT OR REPLACE INTO chunk_embeddings
            (chunk_id,embeddings)
            VALUES(?,?)
            `);
        insertEmbedding.run(chunk.id, embedding)
    }

    search(queryEmbedding: number[], topk: number): SearchResult[] {
        if (!Number.isInteger(topk) || topk < 1 || topk > 10) throw new Error("topK debe estar entre 1 y 10.");
        const stmt = this.db.prepare(`
            SELECT c.id, c.content, c.source, c.heading, c.position, c.char_count, e.distance
            FROM chunk_embeddings e
            JOIN chunks c ON c.id = e.chunk_id
            WHERE e.embeddings MATCH ?
            AND k = ?
            ORDER BY e.distance
            `);

        const rows = stmt.all(serializeEmbedding(queryEmbedding), topk) as SearchRow[];

        return rows.map(row => ({
            chunk: {
                id: row.id,
                content: row.content,
                metadata: {
                    source: row.source,
                    heading: row.heading,
                    position: row.position,
                    charCount: row.char_count,
                }
            },
            distance: row.distance,
        }))
    }

    clear(): void {
        this.db.transaction(() => {
            this.db.exec("DELETE FROM chunk_embeddings; DELETE FROM chunks");
        })();
    }

    get size(): number {
        const row = this.db.prepare(`SELECT COUNT(*) as count FROM chunks`).get() as { count: number };
        return row.count;
    }

    close(): void {
        this.db.close();
    }
}

