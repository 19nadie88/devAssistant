import * as readline from 'readline';
import { runIngest } from '../rag/ingest.js';
import config from '../config.js';
import { DevAssistantAgent } from '../agent/agent.js';
import { ALL_TOOL_DEFINITIONS } from '../agent/tool-registry.js';
import { checkGuardRails, createRateLimiter, stripUnsafeControls } from '../security/guardrails.js';
import { calculateCost } from '../utils/cost-calculator.js';

export async function startCLI(): Promise<void> {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    })

    let closed = false;
    rl.on("close", () => { closed = true; });
    const devAssistantAgent = new DevAssistantAgent(undefined, (title, description) => {
        if (closed) return Promise.resolve(false);
        console.log(`\nIssue propuesto: ${JSON.stringify({ título: stripUnsafeControls(title), descripción: stripUnsafeControls(description) })}`);
        return new Promise(resolve => {
            const onClose = () => resolve(false);
            rl.once("close", onClose);
            rl.question("¿Guardar este issue en ./issues/? [s/N] ", answer => {
                rl.off("close", onClose);
                resolve(answer.trim().toLowerCase() === "s");
            });
        });
    });

    const rateLimiter = createRateLimiter();

    console.log("╔════════════════════════════════════════╗");
    console.log("║         DevAssistant v1.0              ║");
    console.log("║    Agente de Documentación y Código    ║");
    console.log("╚════════════════════════════════════════╝");
    console.log("");
    console.log("💬 Escribe tu pregunta y presiona Enter.");
    console.log("💡 Tip: usa /ingest para cargar documentación");
    console.log("   Comandos: /ingest [path],");
    console.log("             /clear, /stats, /tools, /exit");
    console.log("");


    const promptUser = (): void => {
        if (closed) return;
        rl.question("Tú: ", async (input) => {
            const userInput = input.trim();
            if (!userInput) {
                promptUser();
                return;
            }
            if (userInput === "/stats") {
                const stats = devAssistantAgent.getStats();
                const sessionCost = calculateCost({
                    inputTokens: stats.inputTokens,
                    outputTokens: stats.outputTokens,
                    model: config.anthropicModel
                })
                console.log(`\n📊 Estadísticas de la conversación:`);
                console.log(`   • Turnos: ${stats.turns}`);
                console.log(`   • Tokens de entrada acumulados: ${stats.inputTokens}`);
                console.log(`   • Tokens de salida acumulados: ${stats.outputTokens}`);
                console.log(`   • Costo estimado de sesión: ${sessionCost.formatted}`);
                console.log(`   • Tools calls en último turno: ${stats.toolsCallsLastTurn}\n`);
                promptUser();
                return;
            }
            if (userInput === "/exit" || userInput === "/salida") {
                const stats = devAssistantAgent.getStats();
                const sessionCost = calculateCost({
                    inputTokens: stats.inputTokens,
                    outputTokens: stats.outputTokens,
                    model: config.anthropicModel
                })
                console.log(`\n¡Hasta luego!`);
                console.log(
                    `Resumen: ${stats.turns} turnos ` +
                    `${stats.inputTokens} tokens de entrada ` +
                    `${stats.outputTokens} tokens de salida ` +
                    `${sessionCost.formatted} coste estimado `
                );
                rl.close();
                return;
            }
            if (userInput === "/clear" || userInput === "/limpiar") {
                devAssistantAgent.clearHistory();
                console.log("Historial del agente reiniciado\n");
                promptUser();
                return;
            }

            if (userInput === "/tools") {
                console.log(`\nTools disponibles (${ALL_TOOL_DEFINITIONS.length}):`);
                for (const tool of ALL_TOOL_DEFINITIONS) {
                    const params = Object.keys(tool.input_schema.properties).join(", ");
                    console.log(`   • ${tool.name}(${params})`);
                    const shortDescription = tool.description.split(".")[0] ?? tool.description
                    console.log(`     ${shortDescription}`);
                }
                console.log("");
                promptUser();
                return;
            }

            if (/^\/ingest(?:\s|$)/.test(userInput)) {
                const docsDirectory = userInput.slice("/ingest".length).trim() || config.docsPath;

                try {
                    await runIngest(docsDirectory);
                } catch {
                    console.error("\nNo se pudo completar la ingestión.");
                }
                console.log("");
                promptUser();
                return;
            }


            try {
                const guardRails = checkGuardRails(input, rateLimiter);
                if (!guardRails.safe) {
                    console.log(`\n${guardRails.reason}`);
                    promptUser();
                    return;
                }

                const secureText = guardRails.sanitized;

                process.stdout.write(`\nDevAssistantAgent: \n\n`);
                const response = await devAssistantAgent.chat(secureText, (fragment) => {
                    process.stdout.write(stripUnsafeControls(fragment).replace(/\r/g, ""));
                })
                process.stdout.write("\n");
                if (response.toolsUsed.length > 0) {
                    const uniqueTools = [...new Set(response.toolsUsed)];
                    console.log(`\nHerramientas utilizadas: ${uniqueTools}`);
                }
                console.log("");
            } catch {
                console.error("Error durante la consulta. Comprueba la configuración y vuelve a intentarlo.");
            }
            promptUser();
        });
    }
    promptUser();

}
