import { constants } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";

const EXCLUDED = new Set(["node_modules", "dist", "build", "coverage", "data", "secrets", "credentials", "vendor"]);

export function isAllowedName(name: string): boolean {
    const lower = name.toLowerCase();
    return !lower.startsWith(".") && !EXCLUDED.has(lower) &&
        !/[\x00-\x1F\x7F-\x9F/\\]/.test(name) && !containsSensitiveText(name) &&
        !/(?:^|[._-])(?:secrets?|credentials?|private[-_]?key|id_rsa|id_ed25519|id_ecdsa|id_dsa|kubeconfig)(?:[._-]|$)/i.test(name) &&
        !/\.(?:env|pem|key|pfx|p12|jks|keystore|kdbx|sqlite3?|db)(?:$|[-.])/i.test(name);
}

export async function resolveWorkspacePath(target: string, root = process.cwd()): Promise<string> {
    const absoluteRoot = path.resolve(root);
    const absolutePath = path.resolve(absoluteRoot, target);
    const relative = path.relative(absoluteRoot, absolutePath);
    if (!target || target.includes("\0") || target.split(/[/\\]/).includes("..") ||
        relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new Error("Ruta fuera del espacio de trabajo.");
    }

    let current = await fs.realpath(absoluteRoot);
    for (const component of relative.split(path.sep).filter(Boolean)) {
        if (!isAllowedName(component)) throw new Error("Ruta excluida por la política del espacio de trabajo.");
        current = path.join(current, component);
        if ((await fs.lstat(current)).isSymbolicLink()) throw new Error("Los enlaces simbólicos están excluidos.");
    }
    return current;
}

export async function readWorkspaceText(target: string, maxBytes: number): Promise<string> {
    const file = await resolveWorkspacePath(target);
    const expected = await fs.lstat(file);
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes ||
            stat.ino !== expected.ino || stat.dev !== expected.dev || await fs.realpath(file) !== file) {
            throw new Error("El archivo no es regular, tiene enlaces adicionales o supera el tamaño permitido.");
        }

        const buffer = Buffer.alloc(maxBytes + 1);
        let length = 0;
        while (length < buffer.length) {
            const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
            if (bytesRead === 0) break;
            length += bytesRead;
        }
        if (length > maxBytes) throw new Error("El archivo supera el tamaño permitido.");
        const content = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, length));
        if (containsSensitiveText(content)) throw new Error("El archivo contiene datos binarios o material sensible.");
        return content;
    } finally {
        await handle.close();
    }
}

export function containsSensitiveText(content: string): boolean {
    return /\0|-----BEGIN [^-\r\n]*PRIVATE KEY-----|\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b/.test(content) ||
        /(?:^|\n)\s*(?:[A-Z0-9_]*(?:API_KEY|ACCESS_TOKEN|CLIENT_SECRET|PRIVATE_KEY|PASSWORD))\s*=\s*["']?[^\s"'#$]{8,}/i.test(content);
}
