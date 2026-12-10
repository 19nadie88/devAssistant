import Anthropic from "@anthropic-ai/sdk";
import config from "../config.js";

const client = new Anthropic({ apiKey: config.anthropicApiKey, maxRetries: 0 });

export async function askClaude(propmt: string, systemPropmt?: string): Promise<string> {
    const response = await client.messages.create({
        model: config.anthropicModel,
        max_tokens: 1024,
        ...(systemPropmt && { system: systemPropmt }),
        messages: [{
            role: 'user',
            content: propmt
        }]
    })

    const textBlock = response.content.find((block) => block.type === 'text');

    if (!textBlock || textBlock.type !== "text") {
        throw new Error("Claude no retornó un bloque de texto en la respuesta");
    }

    return textBlock.text;
}

export { client };