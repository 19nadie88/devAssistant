import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { chunkMarkdown, MAX_CHUNK_SIZE } from "../../rag/chunker.js";
import { runIngest } from "../../rag/ingest.js";
import { VectorStore, EMBEDDING_DIMENSIONS } from "../../rag/vector-store.js";

const { mockEmbeddings, settings } = vi.hoisted(() => ({
    mockEmbeddings: vi.fn(),
    settings: { docsPath: "docs", dbPath: "", openaiApiKey: "test-placeholder", openaiEmbeddingModel: "text-embedding-3-small" }
}));
vi.mock("../../config.js", () => ({ default: settings }));
vi.mock("openai", () => ({
    default: class {
        embeddings = { create: mockEmbeddings };
    }
}));

let root: string;
beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "dev-rag-")));
    vi.spyOn(process, "cwd").mockReturnValue(root);
    settings.dbPath = path.join(root, "index.sqlite");
    mockEmbeddings.mockReset();
});
afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
});

function vector(value: number): number[] {
    const values = Array<number>(EMBEDDING_DIMENSIONS).fill(0);
    values[0] = value;
    return values;
}

function chunk(id: string) {
    return { id, content: id, metadata: { source: "fixture.md", heading: "Inicio", position: 0, charCount: id.length } };
}

test("keeps section content and bounded overlapping windows", () => {
    expect(chunkMarkdown(" \n\t", "blank.md")).toEqual([]);
    const first = "## Uno\nPrimer párrafo.\n\n";
    const second = "## Dos\n" + "abcdefghij".repeat(420) + "🙂\n";
    const chunks = chunkMarkdown(first + second, "fixture.md");
    expect(chunks[0]?.content).toBe(first);
    expect(new Set(chunks.map(part => part.id)).size).toBe(chunks.length);

    const windows = chunks.slice(1);
    expect(windows.length).toBeGreaterThan(2);
    let restored = windows[0]!.content;
    for (const window of windows.slice(1)) {
        expect(window.content.length).toBeLessThanOrEqual(MAX_CHUNK_SIZE);
        expect(window.content.slice(0, 200)).toBe(restored.slice(-200));
        restored += window.content.slice(200);
    }
    expect(restored).toBe(second);
});

test("returns raw L2 distance in ascending order and atomically replaces vectors", () => {
    const store = new VectorStore(settings.dbPath);
    try {
        store.replaceAll([chunk("near"), chunk("far")], [vector(0), vector(3)]);
        expect(store.search(vector(0), 2).map(({ chunk, distance }) => [chunk.id, distance]))
            .toEqual([["near", 0], ["far", 3]]);
        store.insert(chunk("near"), vector(1));
        expect(store.search(vector(0), 2).map(result => result.distance)).toEqual([1, 3]);
        expect(() => store.replaceAll([chunk("bad")], [[1]])).toThrow("dimensiones");
        const invalid = { ...chunk("bad"), content: null as unknown as string };
        expect(() => store.replaceAll([chunk("new"), invalid], [vector(0), vector(0)])).toThrow();
        expect(store.search(vector(0), 2).map(result => result.chunk.id)).toEqual(["near", "far"]);
    } finally {
        store.close();
    }
});

test("ingests mock embeddings in index order and preserves the previous index on failure", async () => {
    await fs.mkdir(path.join(root, "docs"));
    await fs.writeFile(path.join(root, "docs", "guide.md"), "## Inicio\nUno.\n\n## Fin\nDos.\n");
    mockEmbeddings.mockResolvedValueOnce({ data: [{ index: 1, embedding: vector(4) }, { index: 0, embedding: vector(1) }] });

    await runIngest();
    const before = new VectorStore(settings.dbPath);
    try {
        expect(before.search(vector(1), 2).map(result => result.distance)).toEqual([0, 3]);
    } finally {
        before.close();
    }

    mockEmbeddings.mockRejectedValueOnce(new Error("Proveedor no disponible"));
    await expect(runIngest()).rejects.toThrow("Proveedor no disponible");
    mockEmbeddings.mockResolvedValueOnce({ data: [{ index: 0, embedding: vector(0) }] });
    await expect(runIngest()).rejects.toThrow("incompleto");

    const after = new VectorStore(settings.dbPath);
    try {
        expect(after.search(vector(1), 2).map(result => result.distance)).toEqual([0, 3]);
    } finally {
        after.close();
    }
});

test("keeps the existing index when the source directory has no indexable Markdown", async () => {
    await fs.mkdir(path.join(root, "docs"));
    await fs.writeFile(path.join(root, "docs", "empty.md"), "\n\t");
    const initial = new VectorStore(settings.dbPath);
    try {
        initial.insert(chunk("existing"), vector(1));
    } finally {
        initial.close();
    }

    await runIngest();

    expect(mockEmbeddings).not.toHaveBeenCalled();
    const after = new VectorStore(settings.dbPath);
    try {
        expect(after.search(vector(1), 1)[0]?.chunk.id).toBe("existing");
    } finally {
        after.close();
    }
});

test("opens an existing vec0 index configured with the legacy default metric", () => {
    const legacy = new Database(settings.dbPath);
    try {
        sqliteVec.load(legacy);
        legacy.exec(`
            CREATE TABLE chunks (
                id TEXT PRIMARY KEY, content TEXT NOT NULL, source TEXT NOT NULL,
                heading TEXT NOT NULL, position INTEGER NOT NULL, char_count INTEGER NOT NULL
            );
            CREATE VIRTUAL TABLE chunk_embeddings USING vec0 (
                chunk_id TEXT PARTITION KEY, embeddings float[1536]
            );
            INSERT INTO chunks VALUES ('legacy', 'Texto', 'fixture.md', 'Inicio', 0, 5);
        `);
        legacy.prepare("INSERT INTO chunk_embeddings (chunk_id, embeddings) VALUES (?, ?)").run(
            "legacy", Buffer.from(new Float32Array(vector(3)).buffer)
        );
    } finally {
        legacy.close();
    }

    const store = new VectorStore(settings.dbPath);
    try {
        expect(store.search(vector(1), 1)[0]).toMatchObject({ chunk: { id: "legacy" }, distance: 2 });
    } finally {
        store.close();
    }
});
