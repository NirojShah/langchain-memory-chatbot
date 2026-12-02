import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mock } from "node:test";
import mongoose from "mongoose";
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";

import app from "../src/app.js";
import {
    CustomError,
    globalErrorHandler,
    BAD_REQUEST,
    UNAUTHORIZED,
    FORBIDDEN,
    NOT_FOUND,
    CONFLICT,
    INTERNAL_SERVER_ERROR,
    OK,
    STATUS_MESSAGES,
    getStatusMessage,
} from "../src/utility/index.js";
import DatabaseConnection from "../src/utility/db.connection.js";

app.log.level = "silent";

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
const ORIGINAL_MONGODB_URI = process.env.MONGODB_URI;

describe("Utility & Core App Unit Tests", () => {
    afterEach(() => {
        mock.reset();
        if (ORIGINAL_NODE_ENV === undefined) {
            delete process.env.NODE_ENV;
        } else {
            process.env.NODE_ENV = ORIGINAL_NODE_ENV;
        }
        if (ORIGINAL_MONGODB_URI === undefined) {
            delete process.env.MONGODB_URI;
        } else {
            process.env.MONGODB_URI = ORIGINAL_MONGODB_URI;
        }
    });

    describe("CustomError & statusCodes - Unit Tests", () => {
        it("CustomError constructs from status item, custom message, or raw string", () => {
            const fromStatus = new CustomError(BAD_REQUEST);
            assert.equal(fromStatus.statusCode, 400);
            assert.equal(fromStatus.message, "Bad Request");
            assert.equal(fromStatus.isOperational, true);

            const fromStatusWithMsg = new CustomError(NOT_FOUND, "Record missing", false);
            assert.equal(fromStatusWithMsg.statusCode, 404);
            assert.equal(fromStatusWithMsg.message, "Record missing");
            assert.equal(fromStatusWithMsg.isOperational, false);

            const fromString = new CustomError("Teapot error", 418);
            assert.equal(fromString.statusCode, 418);
            assert.equal(fromString.message, "Teapot error");
        });

        it("CustomError static factories set expected HTTP status codes and messages", () => {
            assert.equal(CustomError.badRequest("Bad input").statusCode, BAD_REQUEST.code);
            assert.equal(CustomError.unauthorized("No auth").statusCode, UNAUTHORIZED.code);
            assert.equal(CustomError.forbidden("Denied").statusCode, FORBIDDEN.code);
            assert.equal(CustomError.notFound("Missing").statusCode, NOT_FOUND.code);
            assert.equal(CustomError.conflict("Duplicate").statusCode, CONFLICT.code);
            assert.equal(CustomError.internal("Crash").statusCode, INTERNAL_SERVER_ERROR.code);
        });

        it("statusCodes helpers return formatted status payloads and fallback messages", () => {
            assert.deepEqual(OK("All good"), { code: 200, message: "All good" });
            assert.deepEqual(OK.withMessage("Custom OK"), { code: 200, message: "Custom OK" });
            assert.equal(getStatusMessage(404), "Not Found");
            assert.equal(getStatusMessage(599), INTERNAL_SERVER_ERROR.message);
        });
    });

    describe("globalErrorHandler & App Health Check - Unit & API Tests", () => {
        const createMockReplyAndRequest = () => {
            let statusCode = 0;
            let sentBody: any = null;
            const reply = {
                status: (code: number) => {
                    statusCode = code;
                    return {
                        send: (body: any) => {
                            sentBody = body;
                            return reply;
                        },
                    };
                },
            } as unknown as FastifyReply;
            const request = {
                log: { error: () => {} },
            } as unknown as FastifyRequest;
            return { request, reply, getResult: () => ({ statusCode, sentBody }) };
        };

        it("globalErrorHandler formats CustomError and Fastify validation errors", () => {
            const customCtx = createMockReplyAndRequest();
            globalErrorHandler(CustomError.conflict("Already exists"), customCtx.request, customCtx.reply);
            assert.deepEqual(customCtx.getResult(), {
                statusCode: 409,
                sentBody: { success: false, statusCode: 409, message: "Already exists" },
            });

            const valCtx = createMockReplyAndRequest();
            const validationErr = Object.assign(new Error("Bad schema"), {
                validation: [{ message: "must have required property" }],
            }) as unknown as FastifyError;
            globalErrorHandler(validationErr, valCtx.request, valCtx.reply);
            assert.equal(valCtx.getResult().statusCode, 400);
            assert.equal(valCtx.getResult().sentBody.message, STATUS_MESSAGES.VALIDATION_ERROR);
            assert.equal(valCtx.getResult().sentBody.errors.length, 1);
        });

        it("globalErrorHandler masks 500 error messages in production mode", () => {
            process.env.NODE_ENV = "production";
            const prodCtx = createMockReplyAndRequest();
            globalErrorHandler(new Error("Sensitive stack detail"), prodCtx.request, prodCtx.reply);
            assert.deepEqual(prodCtx.getResult(), {
                statusCode: 500,
                sentBody: {
                    success: false,
                    statusCode: 500,
                    message: INTERNAL_SERVER_ERROR.message,
                },
            });
        });

        it("GET / returns 200 with API running status message", async () => {
            const response = await app.inject({ method: "GET", url: "/" });
            assert.equal(response.statusCode, 200);
            assert.deepEqual(JSON.parse(response.body), {
                message: STATUS_MESSAGES.API_RUNNING,
            });
        });
    });

    describe("DatabaseConnection - Unit Tests", () => {
        it("DatabaseConnection throws when MONGODB_URI is not defined", async () => {
            delete process.env.MONGODB_URI;
            mock.method(console, "error", () => {});

            await assert.rejects(
                () => DatabaseConnection(),
                { message: "MONGODB_URI is not defined in environment variables" }
            );
        });

        it("DatabaseConnection connects via mongoose.connect and rethrows on failure", async () => {
            process.env.MONGODB_URI = "mongodb://localhost:27017/testdb";
            let connectedUri = "";
            mock.method(console, "log", () => {});
            mock.method(console, "error", () => {});
            mock.method(mongoose, "connect", async (uri: string) => {
                connectedUri = uri;
                return mongoose;
            });

            await DatabaseConnection();
            assert.equal(connectedUri, "mongodb://localhost:27017/testdb");

            mock.method(mongoose, "connect", async () => {
                throw new Error("Connection refused");
            });

            await assert.rejects(
                () => DatabaseConnection(),
                { message: "Connection refused" }
            );
        });
    });
});
