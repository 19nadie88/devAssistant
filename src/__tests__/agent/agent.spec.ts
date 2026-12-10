
import { beforeEach, expect, test, vi } from 'vitest';
import { DevAssistantAgent } from '../../agent/agent.js';

const { mockCreate, mockStream, mockExecuteAnyTool } = vi.hoisted(() => ({
    mockCreate: vi.fn(),
    mockStream: vi.fn(),
    mockExecuteAnyTool: vi.fn()
}));

vi.mock('../../llm/anthropic-client.js', () => ({
    client: {
        messages: {
            create: mockCreate,
            stream: mockStream
        }
    }
}));

vi.mock('../../agent/tool-registry.js', () => ({
    ALL_TOOL_DEFINITIONS: [],
    executeAnyTool: mockExecuteAnyTool
}));

vi.mock('../../config.js', () => ({
    default: {
        anthropicModel: 'claude-sonnet-4-6'
    }
}));

beforeEach(() => {
    vi.resetAllMocks();
});

test('agent responds without executing tools', async () => {
    // Arrange
    const agent = new DevAssistantAgent();

    mockCreate.mockResolvedValue({
        stop_reason: 'end_turn',
        content: [
            {
                type: 'text',
                text: 'Hola, soy DevAssistant'
            }
        ],
        usage: {
            input_tokens: 100,
            output_tokens: 50
        }
    });

    // Act
    const response = await agent.chat('Hola');
    const stats = agent.getStats();

    // Assert
    expect(response.text).toBe('Hola, soy DevAssistant');
    expect(response.toolsUsed).toEqual([]);
    expect(response.inputTokens).toBe(100);
    expect(response.outputTokens).toBe(50);

    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockExecuteAnyTool).not.toHaveBeenCalled();

    expect(stats.turns).toBe(1);
    expect(stats.toolsCallsLastTurn).toBe(0);
});

test('agent responds after executing one tool', async () => {
    // Arrange
    const agent = new DevAssistantAgent();
    mockExecuteAnyTool.mockResolvedValue(
        'package.json\nREADME.md\nsrc/'
    );

    const firstResponse = {
        stop_reason: 'tool_use',
        content: [
            {
                type: 'tool_use',
                id: 'tool_001',
                name: 'list_files',
                input: {
                    path: '.'
                }
            }
        ],
        usage: {
            input_tokens: 100,
            output_tokens: 50
        }
    };

    const secondResponse = {
        stop_reason: 'end_turn',
        content: [
            {
                type: 'text',
                text: 'Tu proyecto contiene tres elementos.'
            }
        ],
        usage: {
            input_tokens: 200,
            output_tokens: 80
        }
    };

    mockCreate
        .mockResolvedValueOnce(firstResponse)
        .mockResolvedValueOnce(secondResponse);

    // Act
    const response = await agent.chat('Hola');
    const stats = agent.getStats();

    // Assert
    expect(response.text).toBe('Tu proyecto contiene tres elementos.');
    expect(response.toolsUsed).toEqual(['list_files']);
    expect(response.inputTokens).toBe(300);
    expect(response.outputTokens).toBe(130);

    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(mockExecuteAnyTool).toHaveBeenCalledTimes(1);

    expect(stats.turns).toBe(1);
    expect(stats.toolsCallsLastTurn).toBe(1);
});

test('agent resets tool calls between turns', async () => {
    // Arrange
    const agent = new DevAssistantAgent();
    mockExecuteAnyTool.mockResolvedValue('package.json\nREADME.md\nsrc/');

    mockCreate
        .mockResolvedValueOnce({
            stop_reason: 'tool_use',
            content: [
                {
                    type: 'tool_use',
                    id: 'tool_001',
                    name: 'list_files',
                    input: { path: '.' }
                }
            ],
            usage: { input_tokens: 100, output_tokens: 50 }
        })
        .mockResolvedValueOnce({
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: 'Tu proyecto contiene tres elementos.' }],
            usage: { input_tokens: 200, output_tokens: 80 }
        })
        .mockResolvedValueOnce({
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: 'De nada.' }],
            usage: { input_tokens: 250, output_tokens: 10 }
        });

    // Act
    await agent.chat('¿Qué contiene mi proyecto?');
    const firstTurnStats = agent.getStats();

    await agent.chat('Gracias');
    const secondTurnStats = agent.getStats();

    // Assert
    expect.soft(firstTurnStats.turns).toBe(1);
    expect.soft(firstTurnStats.toolsCallsLastTurn).toBe(1);
    expect.soft(secondTurnStats.turns).toBe(2);
    expect.soft(secondTurnStats.toolsCallsLastTurn).toBe(0);
    expect.soft(mockCreate).toHaveBeenCalledTimes(3);
    expect.soft(mockExecuteAnyTool).toHaveBeenCalledTimes(1);
});

test('agent responds after executing multiple tools', async () => {
    // Arrange
    const agent = new DevAssistantAgent();
    const listFilesResult = 'package.json\nREADME.md\nsrc/';
    const readFileResult = '{"name":"dev-assistant"}';

    mockExecuteAnyTool
        .mockResolvedValueOnce(listFilesResult)
        .mockResolvedValueOnce(readFileResult);

    mockCreate
        .mockResolvedValueOnce({
            stop_reason: 'tool_use',
            content: [
                {
                    type: 'tool_use',
                    id: 'tool_001',
                    name: 'list_files',
                    input: { path: '.' }
                },
                {
                    type: 'tool_use',
                    id: 'tool_002',
                    name: 'read_file',
                    input: { path: 'package.json' }
                }
            ],
            usage: { input_tokens: 100, output_tokens: 80 }
        })
        .mockResolvedValueOnce({
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: 'He analizado tu proyecto.' }],
            usage: { input_tokens: 300, output_tokens: 50 }
        });

    // Act
    const response = await agent.chat('Analiza mi proyecto.');

    // Assert
    expect(response.text).toBe('He analizado tu proyecto.');
    expect(response.toolsUsed).toEqual(['list_files', 'read_file']);
    expect(response.inputTokens).toBe(400);
    expect(response.outputTokens).toBe(130);

    expect(mockExecuteAnyTool).toHaveBeenCalledTimes(2);
    expect(mockExecuteAnyTool).toHaveBeenNthCalledWith(1, 'list_files', { path: '.' });
    expect(mockExecuteAnyTool).toHaveBeenNthCalledWith(2, 'read_file', { path: 'package.json' });

    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(mockCreate).toHaveBeenNthCalledWith(2, expect.objectContaining({
        messages: expect.arrayContaining([
            {
                role: 'user',
                content: [
                    { type: 'tool_result', tool_use_id: 'tool_001', content: listFilesResult },
                    { type: 'tool_result', tool_use_id: 'tool_002', content: readFileResult }
                ]
            }
        ])
    }));
});

test('agent responds after reaching the maximum tool calls', async () => {
    // Arrange
    const agent = new DevAssistantAgent();
    const toolUseBlocks = Array.from({ length: 8 }, (_, index) => {
        const fileNumber = index + 1;
        return {
            type: 'tool_use',
            id: `tool_${fileNumber}`,
            name: 'read_file',
            input: { path: `file_${fileNumber}.ts` }
        };
    });

    mockExecuteAnyTool.mockResolvedValue('export {};');
    mockCreate
        .mockResolvedValueOnce({
            stop_reason: 'tool_use',
            content: toolUseBlocks,
            usage: { input_tokens: 100, output_tokens: 80 }
        })
        .mockResolvedValueOnce({
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: 'He analizado todos los archivos.' }],
            usage: { input_tokens: 300, output_tokens: 50 }
        });

    // Act
    const response = await agent.chat('Analiza todos los archivos.');
    const stats = agent.getStats();

    // Assert
    expect.soft(response.text).toBe('He analizado todos los archivos.');
    expect.soft(response.toolsUsed).toHaveLength(8);
    expect.soft(stats.turns).toBe(1);
    expect.soft(stats.toolsCallsLastTurn).toBe(8);
    expect.soft(mockCreate).toHaveBeenCalledTimes(2);
    expect.soft(mockExecuteAnyTool).toHaveBeenCalledTimes(8);
});

test('agent prevents exceeding the maximum tool calls', async () => {
    // Arrange
    const agent = new DevAssistantAgent();
    const fileContent = 'export {};';
    const toolUseBlocks = Array.from({ length: 10 }, (_, index) => {
        const fileNumber = index + 1;
        return {
            type: 'tool_use',
            id: `tool_${fileNumber}`,
            name: 'read_file',
            input: { path: `file_${fileNumber}.ts` }
        };
    });

    mockExecuteAnyTool.mockResolvedValue(fileContent);
    mockCreate
        .mockResolvedValueOnce({
            stop_reason: 'tool_use',
            content: toolUseBlocks.slice(0, 6),
            usage: { input_tokens: 100, output_tokens: 80 }
        })
        .mockResolvedValueOnce({
            stop_reason: 'tool_use',
            content: toolUseBlocks.slice(6),
            usage: { input_tokens: 300, output_tokens: 50 }
        })
        .mockResolvedValueOnce({
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: 'He analizado los archivos disponibles.' }],
            usage: { input_tokens: 500, output_tokens: 50 }
        });

    // Act
    const response = await agent.chat('Analiza los archivos disponibles.');
    const stats = agent.getStats();

    // Assert
    expect.soft(response.text).toBe('He analizado los archivos disponibles.');
    expect.soft(response.toolsUsed).toHaveLength(8);
    expect.soft(stats.turns).toBe(1);
    expect.soft(stats.toolsCallsLastTurn).toBe(8);
    expect.soft(mockCreate).toHaveBeenCalledTimes(3);
    expect.soft(mockExecuteAnyTool).toHaveBeenCalledTimes(8);
    expect.soft(mockExecuteAnyTool).toHaveBeenCalledWith('read_file', { path: 'file_8.ts' });
    expect.soft(mockExecuteAnyTool).not.toHaveBeenCalledWith('read_file', { path: 'file_9.ts' });
    expect.soft(mockExecuteAnyTool).not.toHaveBeenCalledWith('read_file', { path: 'file_10.ts' });

    const thirdCallMessages = mockCreate.mock.calls[2]?.[0].messages;
    const secondBatchResults = thirdCallMessages?.find(
        (message: { role: string; content: unknown }) =>
            message.role === 'user' && Array.isArray(message.content) &&
            message.content.some(block => block.type === 'tool_result' && block.tool_use_id === 'tool_7')
    );
    expect.soft(secondBatchResults).toEqual(expect.objectContaining({
        role: 'user',
        content: expect.arrayContaining([
            expect.objectContaining({ type: 'tool_result', tool_use_id: 'tool_7', content: fileContent }),
            expect.objectContaining({ type: 'tool_result', tool_use_id: 'tool_8', content: fileContent }),
            expect.objectContaining({ type: 'tool_result', tool_use_id: 'tool_9', is_error: true }),
            expect.objectContaining({ type: 'tool_result', tool_use_id: 'tool_10', is_error: true })
        ])
    }));
    expect.soft(secondBatchResults?.content ?? []).toHaveLength(4);
});

test('agent prevents infinite LLM calls', async () => {
    // Arrange
    const agent = new DevAssistantAgent();
    mockExecuteAnyTool.mockResolvedValue('export {};');

    for (let request = 1; request <= 10; request++) {
        mockCreate.mockResolvedValueOnce({
            stop_reason: 'tool_use',
            content: [{
                type: 'tool_use',
                id: `tool_${request}`,
                name: 'read_file',
                input: { path: `file_${request}.ts` }
            }],
            usage: { input_tokens: 100, output_tokens: 50 }
        });
    }

    // Act
    const response = await agent.chat('Analiza el proyecto.');
    const stats = agent.getStats();

    // Assert
    expect.soft(mockCreate).toHaveBeenCalledTimes(10);
    expect.soft(mockExecuteAnyTool).toHaveBeenCalledTimes(8);
    expect.soft(stats.toolsCallsLastTurn).toBe(8);
    expect.soft(response.toolsUsed).toHaveLength(8);
    expect.soft(stats.turns).toBe(1);
    expect.soft(response.text).toContain('límite de 10 llamadas al modelo');

    mockCreate.mockReset().mockResolvedValueOnce({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Continuamos.' }],
        usage: { input_tokens: 100, output_tokens: 50 }
    });
    await agent.chat('Continúa.');

    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({
        messages: expect.arrayContaining([
            {
                role: 'user',
                content: [expect.objectContaining({
                    type: 'tool_result',
                    tool_use_id: 'tool_10',
                    is_error: true
                })]
            }
        ])
    }));
});

test('streams one generation per iteration and records tool failures and usage', async () => {
    const agent = new DevAssistantAgent();
    const toolRequest = { type: 'tool_use', id: 'tool_1', name: 'read_file', input: { file_path: 'file.ts' } };
    const plan = { type: 'text', text: 'Voy a leer. ' };
    const final = { type: 'text', text: 'El archivo no está disponible.' };
    let onEvent: (event: unknown) => void;
    const emitDelta = (text: string) => onEvent({ type: 'content_block_delta', delta: { type: 'text_delta', text } });
    const stream = {
        on: vi.fn((_event: string, handler: typeof onEvent) => {
            onEvent = handler;
            return stream;
        }),
        finalMessage: vi.fn()
            .mockImplementationOnce(async () => {
                onEvent({ type: "content_block_start", content_block: plan });
                return { stop_reason: 'tool_use', content: [plan, toolRequest], usage: { input_tokens: 10, output_tokens: 2 } };
            })
            .mockImplementationOnce(async () => {
                emitDelta('El archivo ');
                emitDelta('no está disponible.');
                return { stop_reason: 'end_turn', content: [final], usage: { input_tokens: 20, output_tokens: 5 } };
            })
    };
    mockStream.mockReturnValue(stream);
    mockExecuteAnyTool.mockRejectedValueOnce(new Error('Lectura fallida'));
    const output = vi.fn();

    const response = await agent.chat('Lee el archivo.', output);

    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockStream).toHaveBeenCalledTimes(2);
    expect(response).toEqual({ text: plan.text + final.text, toolsUsed: ['read_file'], inputTokens: 30, outputTokens: 7 });
    expect(output.mock.calls.flat().join('')).toBe(response.text);
    expect(agent.getStats()).toEqual({ inputTokens: 30, outputTokens: 7, turns: 1, toolsCallsLastTurn: 1 });
    expect(mockStream.mock.calls[1]?.[0].messages.slice(-2)).toEqual([
        { role: 'assistant', content: [plan, toolRequest] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tool_1', content: 'Lectura fallida', is_error: true }] }
    ]);

    mockCreate.mockResolvedValueOnce({ stop_reason: 'end_turn', content: [final], usage: { input_tokens: 4, output_tokens: 2 } });
    await agent.chat('Siguiente.');
    expect(mockCreate.mock.calls[0]?.[0].messages.at(-2)).toEqual({ role: 'assistant', content: [final] });
});

test('rejects concurrent turns and discards incomplete history after a stream error', async () => {
    const agent = new DevAssistantAgent();
    const failure = new Error('Stream interrumpido');
    let rejectStream!: (error: Error) => void;
    const pending = new Promise((_, reject) => { rejectStream = reject; });
    mockStream.mockReturnValue({
        on: (_event: string, handler: (event: unknown, snapshot: unknown) => void) => ({
            finalMessage: () => {
                handler({ type: 'message_start' }, {
                    usage: { input_tokens: 8, cache_read_input_tokens: 12, output_tokens: 1 }
                });
                return pending;
            }
        })
    });

    const first = agent.chat('Petición fallida', vi.fn());
    await expect(agent.chat('Petición concurrente')).rejects.toThrow('turno en curso');
    rejectStream(failure);
    await expect(first).rejects.toThrow(failure);
    expect(agent.getStats()).toMatchObject({ inputTokens: 20, outputTokens: 1 });

    mockCreate.mockResolvedValueOnce({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Recuperado.' }],
        usage: { input_tokens: 5, output_tokens: 2 }
    });
    await expect(agent.chat('Reintento')).resolves.toMatchObject({ text: 'Recuperado.' });
    expect(mockCreate.mock.calls[0]?.[0].messages).toEqual([{ role: 'user', content: 'Reintento' }]);
});

test('refuses issue creation without explicit authorization', async () => {
    mockCreate
        .mockResolvedValueOnce({
            stop_reason: 'tool_use',
            content: [{ type: 'tool_use', id: 'write', name: 'create_issue', input: { title: 'Tarea', description: 'Texto' } }],
            usage: { input_tokens: 5, output_tokens: 2 }
        })
        .mockResolvedValueOnce({
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: 'Operación rechazada.' }],
            usage: { input_tokens: 5, output_tokens: 2 }
        });
    const agent = new DevAssistantAgent();

    await agent.chat('Analiza la documentación.');

    expect(mockExecuteAnyTool).not.toHaveBeenCalled();
    expect(agent.getStats().toolsCallsLastTurn).toBe(0);
    expect(mockCreate.mock.calls[1]?.[0].messages.at(-1)).toMatchObject({
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'write', is_error: true }]
    });
});
