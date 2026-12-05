import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mock } from "node:test";
import type { FastifyReply, FastifyRequest } from "fastify";

import app from "../src/app.js";
import Message from "../src/module/message/message.model.js";
import { MessageRepository } from "../src/module/message/message.repository.js";
import { MessageService } from "../src/module/message/message.service.js";
import { MessageController } from "../src/module/message/message.controller.js";

app.log.level = "silent";

const VALID_USER_ID = "507f1f77bcf86cd799439011";
const CHAT_ID = "507f1f77bcf86cd799439022";
const MESSAGE_ID = "507f1f77bcf86cd799439033";

describe("Message Module API & Unit Tests", () => {
    afterEach(() => {
        mock.reset();
    });

    describe("POST /message/new-message - API Endpoint", () => {
        it("should create a new message via /message/new-message and return 200", async () => {
            const mockCreatedMessage = {
                _id: MESSAGE_ID,
                chatId: CHAT_ID,
                userId: VALID_USER_ID,
                sender: VALID_USER_ID,
                content: "Hello chatbot!",
                createdAt: new Date("2026-12-02T10:00:00.000Z"),
                updatedAt: new Date("2026-12-02T10:00:00.000Z"),
            };

            mock.method(Message, "create", async () => mockCreatedMessage);

            const response = await app.inject({
                method: "POST",
                url: "/message/new-message",
                payload: {
                    chatId: CHAT_ID,
                    userId: VALID_USER_ID,
                    content: "Hello chatbot!",
                },
            });

            assert.equal(response.statusCode, 200);
            const body = JSON.parse(response.body);
            assert.equal(body._id, MESSAGE_ID);
            assert.equal(body.chatId, CHAT_ID);
            assert.equal(body.userId, VALID_USER_ID);
            assert.equal(body.content, "Hello chatbot!");
        });

        it("should support /message/create-message and /messages/new-message route aliases", async () => {
            mock.method(Message, "create", async (data: any) => ({
                _id: MESSAGE_ID,
                ...data,
            }));

            for (const url of ["/message/create-message", "/messages/new-message"]) {
                const response = await app.inject({
                    method: "POST",
                    url,
                    payload: {
                        chatId: CHAT_ID,
                        userId: VALID_USER_ID,
                        content: "Alias test",
                    },
                });

                assert.equal(response.statusCode, 200);
                const body = JSON.parse(response.body);
                assert.equal(body.content, "Alias test");
            }
        });

        it("should return 500 when database fails to create message", async () => {
            mock.method(Message, "create", async () => {
                throw new Error("Message persistence error");
            });

            const response = await app.inject({
                method: "POST",
                url: "/message/new-message",
                payload: {
                    chatId: CHAT_ID,
                    userId: VALID_USER_ID,
                    content: "Fail me",
                },
            });

            assert.equal(response.statusCode, 500);
            const body = JSON.parse(response.body);
            assert.equal(body.success, false);
            assert.equal(body.message, "Message persistence error");
        });
    });

    describe("MessageController.newMessage - Unit Tests", () => {
        it("newMessage delegates body fields to messageService.createNewMessage and sends 200 response", async () => {
            let capturedArgs: { chatId: string; userId: string; content: string } | null = null;
            const mockService = {
                createNewMessage: async (chatId: string, userId: string, content: string) => {
                    capturedArgs = { chatId, userId, content };
                    return { _id: MESSAGE_ID, chatId, userId, content };
                },
                getMessagesByChatId: async () => [],
            } as unknown as MessageService;

            const controller = new MessageController(mockService);

            let sentCode = 0;
            let sentBody: any = null;
            const reply = {
                code: (statusCode: number) => {
                    sentCode = statusCode;
                    return {
                        send: (data: any) => {
                            sentBody = data;
                            return reply;
                        },
                    };
                },
                send: (data: any) => {
                    sentBody = data;
                    return reply;
                },
            } as unknown as FastifyReply;

            const request = {
                body: { chatId: CHAT_ID, userId: VALID_USER_ID, content: "Controller unit test" },
            } as FastifyRequest<{ Body: { chatId: string; userId: string; content: string } }>;

            await controller.newMessage(request, reply);

            assert.equal(sentCode, 200);
            assert.deepEqual(capturedArgs, {
                chatId: CHAT_ID,
                userId: VALID_USER_ID,
                content: "Controller unit test",
            });
            assert.equal(sentBody._id, MESSAGE_ID);
            assert.equal(sentBody.content, "Controller unit test");
        });
    });

    describe("MessageService.createNewMessage - Unit Tests", () => {
        it("createNewMessage delegates to messageRepository.createNewMessage and returns document", async () => {
            const expectedMessage = {
                _id: MESSAGE_ID,
                chatId: CHAT_ID,
                userId: VALID_USER_ID,
                content: "Service unit test",
            };

            const mockRepo = {
                createNewMessage: async (chatId: string, userId: string, content: string) => {
                    assert.equal(chatId, CHAT_ID);
                    assert.equal(userId, VALID_USER_ID);
                    assert.equal(content, "Service unit test");
                    return expectedMessage;
                },
                fetchMessagesByChatId: async () => [],
            } as unknown as MessageRepository;

            const service = new MessageService(mockRepo);
            const result = await service.createNewMessage(CHAT_ID, VALID_USER_ID, "Service unit test");

            assert.deepEqual(result, expectedMessage);
        });

        it("createNewMessage returns undefined when repository returns null", async () => {
            const mockRepo = {
                createNewMessage: async () => null,
                fetchMessagesByChatId: async () => [],
            } as unknown as MessageRepository;

            const service = new MessageService(mockRepo);
            const result = await service.createNewMessage(CHAT_ID, VALID_USER_ID, "Null case");

            assert.equal(result, undefined);
        });
    });

    describe("MessageRepository.createNewMessage - Unit Tests", () => {
        it("createNewMessage calls Message.create and defaults sender to userId when omitted", async () => {
            let capturedPayload: any = null;
            const createdDoc = {
                _id: MESSAGE_ID,
                chatId: CHAT_ID,
                userId: VALID_USER_ID,
                sender: VALID_USER_ID,
                content: "Repo default sender",
            };

            mock.method(Message, "create", async (data: any) => {
                capturedPayload = data;
                return createdDoc;
            });

            const repo = new MessageRepository();
            const result = await repo.createNewMessage(CHAT_ID, VALID_USER_ID, "Repo default sender");

            assert.deepEqual(capturedPayload, {
                chatId: CHAT_ID,
                userId: VALID_USER_ID,
                content: "Repo default sender",
                sender: VALID_USER_ID,
            });
            assert.deepEqual(result, createdDoc);
        });

        it("createNewMessage preserves explicit sender when provided", async () => {
            let capturedPayload: any = null;
            mock.method(Message, "create", async (data: any) => {
                capturedPayload = data;
                return data;
            });

            const repo = new MessageRepository();
            await repo.createNewMessage(CHAT_ID, VALID_USER_ID, "AI reply", "gpt-4o-mini");

            assert.equal(capturedPayload.sender, "gpt-4o-mini");
        });
    });

    describe("GET /message/messages/:chatId - API Endpoint", () => {
        it("should return 200 and message list for a chat", async () => {
            const mockMessages = [
                {
                    _id: MESSAGE_ID,
                    chatId: CHAT_ID,
                    userId: VALID_USER_ID,
                    sender: VALID_USER_ID,
                    content: "Hello!",
                    createdAt: new Date("2026-12-02T10:00:00.000Z"),
                },
            ];

            mock.method(Message, "find", () => ({
                sort: () => ({
                    skip: () => ({
                        limit: () => ({
                            lean: async () => mockMessages,
                        }),
                    }),
                }),
            }));

            const response = await app.inject({
                method: "GET",
                url: `/message/messages/${CHAT_ID}`,
            });

            assert.equal(response.statusCode, 200);
            const body = JSON.parse(response.body);
            assert.ok(Array.isArray(body));
            assert.equal(body.length, 1);
            assert.equal(body[0]._id, MESSAGE_ID);
            assert.equal(body[0].content, "Hello!");
        });

        it("should apply pagination query parameters across route aliases", async () => {
            let capturedSkip = -1;
            let capturedLimit = -1;

            mock.method(Message, "find", () => ({
                sort: () => ({
                    skip: (s: number) => {
                        capturedSkip = s;
                        return {
                            limit: (l: number) => {
                                capturedLimit = l;
                                return {
                                    lean: async () => [],
                                };
                            },
                        };
                    },
                }),
            }));

            for (const url of [
                `/message/chat-messages/${CHAT_ID}?page=3&limit=5`,
                `/message/my-messages/${CHAT_ID}?page=3&limit=5`,
                `/messages/messages/${CHAT_ID}?page=3&limit=5`,
            ]) {
                const response = await app.inject({ method: "GET", url });
                assert.equal(response.statusCode, 200);
                assert.equal(Number(capturedSkip), 10);
                assert.equal(Number(capturedLimit), 5);
            }
        });
    });

    describe("MessageController.myMessages - Unit Tests", () => {
        it("myMessages delegates chatId, page, and limit to messageService.getMessagesByChatId", async () => {
            let capturedArgs: { chatId: string; page: number; limit: number } | null = null;
            const mockService = {
                createNewMessage: async () => ({}),
                getMessagesByChatId: async (chatId: string, page: number, limit: number) => {
                    capturedArgs = { chatId, page, limit };
                    return [{ _id: MESSAGE_ID, chatId, content: "Hi" }];
                },
            } as unknown as MessageService;

            const controller = new MessageController(mockService);

            let sentCode = 0;
            let sentBody: any = null;
            const reply = {
                code: (statusCode: number) => {
                    sentCode = statusCode;
                    return {
                        send: (data: any) => {
                            sentBody = data;
                            return reply;
                        },
                    };
                },
                send: (data: any) => {
                    sentBody = data;
                    return reply;
                },
            } as unknown as FastifyReply;

            const request = {
                params: { chatId: CHAT_ID },
                query: { page: 2, limit: 25 },
            } as unknown as FastifyRequest<{
                Params: { chatId: string };
                Querystring: { page: number; limit: number };
            }>;

            await controller.myMessages(request, reply);

            assert.equal(sentCode, 200);
            assert.deepEqual(capturedArgs, { chatId: CHAT_ID, page: 2, limit: 25 });
            assert.equal(sentBody.length, 1);
            assert.equal(sentBody[0]._id, MESSAGE_ID);
        });

        it("myMessages defaults page to 1 and limit to 10 when query parameters are omitted", async () => {
            let capturedArgs: { chatId: string; page: number; limit: number } | null = null;
            const mockService = {
                createNewMessage: async () => ({}),
                getMessagesByChatId: async (chatId: string, page: number, limit: number) => {
                    capturedArgs = { chatId, page, limit };
                    return [];
                },
            } as unknown as MessageService;

            const controller = new MessageController(mockService);

            let sentBody: any = null;
            const reply = {
                code: () => ({
                    send: (data: any) => {
                        sentBody = data;
                        return reply;
                    },
                }),
                send: (data: any) => {
                    sentBody = data;
                    return reply;
                },
            } as unknown as FastifyReply;

            const request = {
                params: { chatId: CHAT_ID },
                query: {},
            } as unknown as FastifyRequest<{
                Params: { chatId: string };
                Querystring: { page: number; limit: number };
            }>;

            await controller.myMessages(request, reply);

            assert.deepEqual(capturedArgs, { chatId: CHAT_ID, page: 1, limit: 10 });
            assert.deepEqual(sentBody, []);
        });
    });

    describe("MessageService.getMessagesByChatId - Unit Tests", () => {
        it("getMessagesByChatId delegates to messageRepository.fetchMessagesByChatId and returns result", async () => {
            const expectedMessages = [
                {
                    _id: MESSAGE_ID,
                    chatId: CHAT_ID,
                    userId: VALID_USER_ID,
                    content: "Stored message",
                },
            ];

            const mockRepo = {
                createNewMessage: async () => null,
                fetchMessagesByChatId: async (chatId: string, page: number, limit: number) => {
                    assert.equal(chatId, CHAT_ID);
                    assert.equal(page, 2);
                    assert.equal(limit, 15);
                    return expectedMessages as any;
                },
            } as unknown as MessageRepository;

            const service = new MessageService(mockRepo);
            const result = await service.getMessagesByChatId(CHAT_ID, 2, 15);

            assert.deepEqual(result, expectedMessages);
        });

        it("getMessagesByChatId returns undefined when repository returns null", async () => {
            const mockRepo = {
                createNewMessage: async () => null,
                fetchMessagesByChatId: async () => null as any,
            } as unknown as MessageRepository;

            const service = new MessageService(mockRepo);
            const result = await service.getMessagesByChatId(CHAT_ID, 1, 10);

            assert.equal(result, undefined);
        });
    });

    describe("MessageRepository.fetchMessagesByChatId - Unit Tests", () => {
        it("fetchMessagesByChatId queries Message.find with descending sort and pagination", async () => {
            let capturedFilter: any = null;
            let capturedSort: any = null;
            let capturedSkip = -1;
            let capturedLimit = -1;
            const expectedDocs = [
                {
                    _id: MESSAGE_ID,
                    chatId: CHAT_ID,
                    userId: VALID_USER_ID,
                    content: "Recent message",
                },
            ];

            mock.method(Message, "find", (filter: any) => {
                capturedFilter = filter;
                return {
                    sort: (sortObj: any) => {
                        capturedSort = sortObj;
                        return {
                            skip: (skipCount: number) => {
                                capturedSkip = skipCount;
                                return {
                                    limit: (limitCount: number) => {
                                        capturedLimit = limitCount;
                                        return {
                                            lean: async () => expectedDocs,
                                        };
                                    },
                                };
                            },
                        };
                    },
                };
            });

            const repo = new MessageRepository();
            const result = await repo.fetchMessagesByChatId(CHAT_ID, 3, 20);

            assert.deepEqual(capturedFilter, { chatId: CHAT_ID });
            assert.deepEqual(capturedSort, { createdAt: -1 });
            assert.equal(capturedSkip, 40);
            assert.equal(capturedLimit, 20);
            assert.deepEqual(result, expectedDocs);
        });
    });
});
