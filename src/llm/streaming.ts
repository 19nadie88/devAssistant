import config from "../config.js";
import { client } from "./anthropic-client.js";

export async function streamClaude(propmt: string, systemPropmt?: string): Promise<string> {
    const responseStream = client.messages.stream({
        model: config.anthropicModel,
        max_tokens: 1024,
        ...(systemPropmt && { system: systemPropmt }),
        messages: [{
            role: 'user',
            content: propmt
        }]
    })

    let fullResponse: string = "";

    responseStream.on("text", (chunk) => {
        process.stdout.write(chunk);
        fullResponse += chunk;
    })

    await responseStream.finalMessage();
    process.stdout.write("\n");
    return fullResponse;
}