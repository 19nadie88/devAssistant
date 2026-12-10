import Anthropic from "@anthropic-ai/sdk";
import { AGENT_SYSTEM_PROMPT } from "./system-prompt.js";
import { AgentResponse } from "../types.js";
import { ALL_TOOL_DEFINITIONS, executeAnyTool } from "./tool-registry.js";
import { client } from "../llm/anthropic-client.js";
import config from "../config.js";

const MAX_TOOL_CALLS = 8;
const MAX_LLM_CALLS = 10;

type AuthorizeIssue = (title: string, description: string) => Promise<boolean>;

export class DevAssistantAgent {
    private messages: Anthropic.Messages.MessageParam[] = [];
    private totalInputTokens: number = 0;
    private totalOutputTokens: number = 0;
    private turnInProgress = false;
    private turns: number = 0;
    private toolCallsLastTurn: number = 0;

    constructor(
        private readonly systemPrompt: string = AGENT_SYSTEM_PROMPT,
        private readonly authorizeIssue?: AuthorizeIssue,
    ) { }

    async chat(userMessage: string, onChunk?: (fragment: string) => void): Promise<AgentResponse> {
        if (this.turnInProgress) throw new Error("Ya hay un turno en curso.");
        this.turnInProgress = true;
        const historyLength = this.messages.length;

        try {
            return await this.runTurn(userMessage, onChunk);
        } catch (error) {
            this.messages.length = historyLength;
            throw error;
        } finally {
            this.turnInProgress = false;
        }
    }

    private async runTurn(userMessage: string, onChunk?: (fragment: string) => void): Promise<AgentResponse> {
        this.turns++;
        this.toolCallsLastTurn = 0;
        let toolCallsThisTurn = 0;
        let llmCallsThisTurn = 0;
        const toolsUsed: string[] = [];
        let streamedText = "";
        let inputTokensThisTurn = 0;
        let outputTokensThisTurn = 0;

        this.messages.push({ role: "user", content: userMessage });
        console.log(`\nAgente procesando turno ${this.turns}...`);
        const sdkTools = ALL_TOOL_DEFINITIONS as Anthropic.Messages.Tool[];
        while (llmCallsThisTurn < MAX_LLM_CALLS) {
            llmCallsThisTurn++;
            const request = {
                model: config.anthropicModel,
                max_tokens: 4096,
                system: this.systemPrompt,
                tools: sdkTools,
                messages: [...this.messages],
            };
            this.toolCallsLastTurn = toolCallsThisTurn;
            let knownUsage: Anthropic.Messages.Usage | undefined;
            let response: Anthropic.Messages.Message;
            try {
                response = onChunk
                    ? await client.messages.stream(request).on("streamEvent", (event, snapshot) => {
                        knownUsage = snapshot?.usage ?? knownUsage;
                        let fragment = "";
                        if (event.type === "content_block_start" && event.content_block.type === "text") {
                            fragment = event.content_block.text;
                        } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
                            fragment = event.delta.text;
                        }
                        if (fragment) {
                            streamedText += fragment;
                            onChunk(fragment);
                        }
                    }).finalMessage()
                    : await client.messages.create(request);
                knownUsage = response.usage;
            } finally {
                if (knownUsage) {
                    const input = knownUsage.input_tokens + (knownUsage.cache_creation_input_tokens ?? 0) +
                        (knownUsage.cache_read_input_tokens ?? 0);
                    inputTokensThisTurn += input;
                    outputTokensThisTurn += knownUsage.output_tokens;
                    this.totalInputTokens += input;
                    this.totalOutputTokens += knownUsage.output_tokens;
                }
            }

            const toolUseBlocks = response.content.filter((block): block is Anthropic.Messages.ToolUseBlock => block.type === "tool_use");
            if (response.stop_reason === "end_turn" && response.content.length > 0 && toolUseBlocks.length === 0) {
                this.toolCallsLastTurn = toolCallsThisTurn;
                const finalText = response.content.filter((block): block is Anthropic.Messages.TextBlock => block.type === "text")
                    .map((block) => block.text).join(onChunk ? "" : "\n");
                this.messages.push({ role: "assistant", content: response.content });
                console.log("Respuesta final generada\n");
                return {
                    text: onChunk ? streamedText : finalText,
                    toolsUsed,
                    inputTokens: inputTokensThisTurn,
                    outputTokens: outputTokensThisTurn,
                };
            }
            if (response.stop_reason === "tool_use" && toolUseBlocks.length > 0) {
                this.messages.push({
                    role: "assistant",
                    content: response.content,
                });
                const toolResultContent: Anthropic.Messages.ToolResultBlockParam[] = [];
                for (const block of toolUseBlocks) {
                    if (toolCallsThisTurn >= MAX_TOOL_CALLS) {
                        toolResultContent.push({
                            type: "tool_result",
                            tool_use_id: block.id,
                            content: "Maximum tool calls reached.",
                            is_error: true,
                        });
                        continue;
                    }

                    try {
                        if (!block.input || typeof block.input !== "object" || Array.isArray(block.input)) {
                            throw new Error("La entrada de la herramienta debe ser un objeto.");
                        }
                        if (block.name === "create_issue") {
                            const { title, description } = block.input as Record<string, unknown>;
                            if (typeof title !== "string" || typeof description !== "string" ||
                                !await this.authorizeIssue?.(title, description)) {
                                throw new Error("El usuario no autorizó la creación del issue.");
                            }
                        }

                        toolCallsThisTurn++;
                        toolsUsed.push(block.name);
                        console.log(`Ejecutando tool: ${block.name} [${toolCallsThisTurn}/${MAX_TOOL_CALLS}]`);
                        const toolOutput = await executeAnyTool(block.name, block.input as Record<string, unknown>);
                        console.log(`Tool completada: ${block.name}`);
                        toolResultContent.push({
                            type: "tool_result",
                            tool_use_id: block.id,
                            content: toolOutput ?? "Error: resultado vacío",
                            ...(toolOutput == null ? { is_error: true } : {}),
                        });
                    } catch (error) {
                        toolResultContent.push({
                            type: "tool_result",
                            tool_use_id: block.id,
                            content: error instanceof Error ? error.message : String(error),
                            is_error: true,
                        });
                    }
                }
                this.messages.push({
                    role: "user",
                    content: toolResultContent
                });
                continue;
            }

            console.warn(`Stop reason inesperado: ${response.stop_reason ?? "desconocido"}`);
            const unexpectedText = response.content.filter((block): block is Anthropic.Messages.TextBlock => block.type === "text")
                .map((block) => block.text).join("\n");

            const unexpectedMessage = unexpectedText || `Sesión terminada inesperadamente: ${response.stop_reason ?? "Razón desconocida"}`;

            this.messages.push({
                role: "assistant",
                content: unexpectedMessage
            });

            if (onChunk && !unexpectedText) onChunk(unexpectedMessage);
            this.toolCallsLastTurn = toolCallsThisTurn;
            return {
                text: onChunk ? streamedText + (unexpectedText ? "" : unexpectedMessage) : unexpectedMessage,
                toolsUsed,
                inputTokens: inputTokensThisTurn,
                outputTokens: outputTokensThisTurn
            };
        }
        this.toolCallsLastTurn = toolCallsThisTurn;
        console.warn(`Límite de ${MAX_LLM_CALLS} llamadas al modelo alcanzado en este turno`);
        const limitMessage =
            `He alcanzado el límite de ${MAX_LLM_CALLS} llamadas al modelo por turno. ` +
            `Para completar esta tarea, intenta dividirla en preguntas más específicas.`;

        this.messages.push({
            role: "assistant",
            content: limitMessage,
        });

        onChunk?.(limitMessage);
        return {
            text: streamedText + limitMessage,
            toolsUsed,
            inputTokens: inputTokensThisTurn,
            outputTokens: outputTokensThisTurn,
        };
    }

    clearHistory(): void {
        if (this.turnInProgress) throw new Error("Ya hay un turno en curso.");
        this.messages = [];
        this.turns = 0;
        this.toolCallsLastTurn = 0;
        console.log("Historial del agente limpio");
    }

    getStats(): {
        inputTokens: number;
        outputTokens: number;
        turns: number;
        toolsCallsLastTurn: number;
    } {
        return {
            inputTokens: this.totalInputTokens,
            outputTokens: this.totalOutputTokens,
            turns: this.turns,
            toolsCallsLastTurn: this.toolCallsLastTurn
        }
    }
}
