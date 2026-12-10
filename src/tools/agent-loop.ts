import Anthropic from "@anthropic-ai/sdk";
import type { ToolDefinition } from "../types.js";
import { TOOL_DEFINITIONS } from "./definitions.js";
import { client } from "../llm/anthropic-client.js";
import config from "../config.js";
import { executeTool } from "./executor.js";

const MAX_ITERATIONS = 10;
const MAX_TOOLS = 8;

export async function runWithTools(prompt: string, systemPrompt?: string, tools?: ToolDefinition[]): Promise<string> {

    const messages: Anthropic.Messages.MessageParam[] = [{
        role: "user", content: prompt
    }];

    const sdkTools = (tools ?? TOOL_DEFINITIONS) as Anthropic.Messages.Tool[];
    let toolCalls = 0;

    for (let i = 0; i < MAX_ITERATIONS; i++) {
        console.log(`\nPensando...(iteración ${i + 1})`);

        const response = await client.messages.create({
            model: config.anthropicModel,
            max_tokens: 4096,
            ...(systemPrompt && { system: systemPrompt }),
            tools: sdkTools,
            messages
        })

        if (response.stop_reason === "end_turn") {
            const finalText = response.content.filter((block): block is Anthropic.Messages.TextBlock => block.type === "text")
                .map((block) => block.text).join("\n");

            console.log("Respuesta final generada\n");

            return finalText;
        }

        if (response.stop_reason === "tool_use") {
            messages.push({
                role: "assistant",
                content: response.content,
            });

            const toolUseBlocks = response.content.filter((block): block is Anthropic.Messages.ToolUseBlock => block.type === "tool_use");

            const results: Anthropic.Messages.ToolResultBlockParam[] = [];
            for (const block of toolUseBlocks) {
                if (toolCalls === MAX_TOOLS || !block.input || typeof block.input !== "object" || Array.isArray(block.input)) {
                    results.push({
                        type: "tool_result",
                        tool_use_id: block.id,
                        content: toolCalls === MAX_TOOLS ? "Maximum tool calls reached." : "Entrada inválida.",
                        is_error: true,
                    });
                    continue;
                }

                toolCalls++;
                try {
                    const content = await executeTool(block.name, block.input as Record<string, unknown>);
                    results.push({ type: "tool_result", tool_use_id: block.id, content });
                } catch (error) {
                    results.push({
                        type: "tool_result",
                        tool_use_id: block.id,
                        content: error instanceof Error ? error.message : "La herramienta no pudo completarse.",
                        is_error: true,
                    });
                }
            }

            messages.push({
                role: "user",
                content: results
            });

            continue;
        }

        console.warn(`Stop reason inesperado: ${response.stop_reason ?? "desconocido"}`);

        const consolidateMessageText = response.content.filter((block): block is Anthropic.Messages.TextBlock =>
            block.type === "text").map(block => block.text).join("\n");

        return consolidateMessageText || `Sesión terminada: ${response.stop_reason ?? "razón desconocida"}`;
    }

    console.warn(`Límite de ${MAX_ITERATIONS} iteraciones alcanzado`);

    return (`Lo siento, no pude completar la tarea en el máximo de iteraciones ${MAX_ITERATIONS}.`)
}