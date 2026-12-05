import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mock } from "node:test";
import { createHash } from "node:crypto";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

import { AuthService as ModuleAuthService } from "../src/module/services/auth.service.js";
import { AuthService as RootAuthService } from "../src/auth/auth.service.js";
import type { UserRepository } from "../src/module/user/user.repository.js";

const VALID_USER_ID = "507f1f77bcf86cd799439011";
const ORIGINAL_JWT_SECRET = process.env.JWT_ACCESS_SECRET;

describe("Auth Service Unit Tests", () => {
    afterEach(() => {
        mock.reset();
        if (ORIGINAL_JWT_SECRET === undefined) {
            delete process.env.JWT_ACCESS_SECRET;
        } else {
            process.env.JWT_ACCESS_SECRET = ORIGINAL_JWT_SECRET;
        }
    });

    describe("Module AuthService.login - Unit Tests", () => {
        it("login throws 400 when email or password is missing or whitespace", async () => {
            const authService = new ModuleAuthService({} as UserRepository);

            await assert.rejects(
                () => authService.login("   ", "secret123"),
                (err: any) => err.statusCode === 400 && err.message === "Email and password are required"
            );

            await assert.rejects(
                () => authService.login("user@example.com", ""),
                (err: any) => err.statusCode === 400 && err.message === "Email and password are required"
            );
        });

        it("login throws 401 when user is not found or password does not match", async () => {
            const notFoundRepo = {
                findByEmailForAuth: async () => null,
            } as unknown as UserRepository;

            await assert.rejects(
                () => new ModuleAuthService(notFoundRepo).login("missing@example.com", "pass1234"),
                (err: any) => err.statusCode === 401 && err.message === "Invalid email or password"
            );

            const hashedPassword = await bcrypt.hash("correctPass", 10);
            const wrongPassRepo = {
                findByEmailForAuth: async () => ({
                    _id: VALID_USER_ID,
                    userName: "Alice",
                    email: "alice@example.com",
                    password: hashedPassword,
                }),
            } as unknown as UserRepository;

            await assert.rejects(
                () => new ModuleAuthService(wrongPassRepo).login("alice@example.com", "wrongPass"),
                (err: any) => err.statusCode === 401 && err.message === "Invalid email or password"
            );
        });

        it("login throws error when JWT_ACCESS_SECRET is missing or refresh token update returns null", async () => {
            const hashedPassword = await bcrypt.hash("secret123", 10);
            const repo = {
                findByEmailForAuth: async () => ({
                    _id: VALID_USER_ID,
                    userName: "Alice",
                    email: "alice@example.com",
                    password: hashedPassword,
                }),
                setRefreshTokenHash: async () => null,
            } as unknown as UserRepository;

            delete process.env.JWT_ACCESS_SECRET;
            await assert.rejects(
                () => new ModuleAuthService(repo).login("alice@example.com", "secret123"),
                { message: "JWT_ACCESS_SECRET is not configured" }
            );

            process.env.JWT_ACCESS_SECRET = "unit-test-secret-32-characters-long!";
            await assert.rejects(
                () => new ModuleAuthService(repo).login("alice@example.com", "secret123"),
                (err: any) => err.statusCode === 401 && err.message === "Invalid email or password"
            );
        });

        it("login issues accessToken and stores hashed refreshToken on valid credentials", async () => {
            process.env.JWT_ACCESS_SECRET = "unit-test-secret-32-characters-long!";
            const hashedPassword = await bcrypt.hash("secret123", 10);
            let capturedUserId = "";
            let capturedHash = "";

            const repo = {
                findByEmailForAuth: async (email: string) => {
                    assert.equal(email, "alice@example.com");
                    return {
                        _id: VALID_USER_ID,
                        userName: "Alice",
                        email: "alice@example.com",
                        password: hashedPassword,
                    };
                },
                setRefreshTokenHash: async (userId: string, hash: string) => {
                    capturedUserId = userId;
                    capturedHash = hash;
                    return { _id: userId };
                },
            } as unknown as UserRepository;

            const result = await new ModuleAuthService(repo).login("  ALICE@Example.com ", "secret123");

            assert.equal(result.message, "Login successful");
            assert.equal(result.user.email, "alice@example.com");
            assert.ok(result.accessToken);
            assert.ok(result.refreshToken);

            const expectedHash = createHash("sha256").update(result.refreshToken).digest("hex");
            assert.equal(capturedUserId, VALID_USER_ID);
            assert.equal(capturedHash, expectedHash);
        });
    });

    describe("Module AuthService.verifyAccessToken - Unit Tests", () => {
        it("verifyAccessToken throws when JWT_ACCESS_SECRET is missing", () => {
            delete process.env.JWT_ACCESS_SECRET;
            const authService = new ModuleAuthService({} as UserRepository);

            assert.throws(
                () => authService.verifyAccessToken("some.token.here"),
                { message: "JWT_ACCESS_SECRET is not configured" }
            );
        });

        it("verifyAccessToken throws 401 for malformed, expired, or non-ObjectId sub tokens", () => {
            process.env.JWT_ACCESS_SECRET = "unit-test-secret-32-characters-long!";
            const authService = new ModuleAuthService({} as UserRepository);

            assert.throws(
                () => authService.verifyAccessToken("invalid-token"),
                (err: any) => err.statusCode === 401 && err.message === "Invalid or expired access token"
            );

            const expired = jwt.sign({ sub: VALID_USER_ID }, process.env.JWT_ACCESS_SECRET, { expiresIn: "-1s" });
            assert.throws(
                () => authService.verifyAccessToken(expired),
                (err: any) => err.statusCode === 401 && err.message === "Invalid or expired access token"
            );

            const badSub = jwt.sign({ sub: "not-an-object-id" }, process.env.JWT_ACCESS_SECRET, { expiresIn: "5m" });
            assert.throws(
                () => authService.verifyAccessToken(badSub),
                (err: any) => err.statusCode === 401 && err.message === "Invalid or expired access token"
            );
        });

        it("verifyAccessToken returns userId for a valid Bearer token", () => {
            process.env.JWT_ACCESS_SECRET = "unit-test-secret-32-characters-long!";
            const authService = new ModuleAuthService({} as UserRepository);
            const token = jwt.sign({ sub: VALID_USER_ID }, process.env.JWT_ACCESS_SECRET, { expiresIn: "10m" });

            const userId = authService.verifyAccessToken(token);
            assert.equal(userId, VALID_USER_ID);
        });
    });

    describe("Module AuthService.logout - Unit Tests", () => {
        it("logout throws 400 when userId is not a valid ObjectId", async () => {
            const authService = new ModuleAuthService({} as UserRepository);

            await assert.rejects(
                () => authService.logout("invalid-user-id"),
                (err: any) => err.statusCode === 400 && err.message === "Invalid user ID"
            );
        });

        it("logout calls userRepository.logout and returns success message", async () => {
            let loggedOutUserId = "";
            const repo = {
                logout: async (userId: string) => {
                    loggedOutUserId = userId;
                    return { _id: userId };
                },
            } as unknown as UserRepository;

            const result = await new ModuleAuthService(repo).logout(VALID_USER_ID);

            assert.equal(loggedOutUserId, VALID_USER_ID);
            assert.equal(result.message, "Logout successful");
        });
    });

    describe("Root AuthService - Unit Tests", () => {
        it("login validates credentials, omits accessToken when secret unset, and returns token when set", async () => {
            const hashedPassword = await bcrypt.hash("rootSecret", 10);
            const repo = {
                findByEmailForAuth: async () => ({
                    _id: VALID_USER_ID,
                    userName: "RootUser",
                    email: "root@example.com",
                    password: hashedPassword,
                }),
            } as unknown as UserRepository;

            const service = new RootAuthService(repo);

            await assert.rejects(
                () => service.login("", "rootSecret"),
                (err: any) => err.statusCode === 400 && err.message === "Email and password are required"
            );

            delete process.env.JWT_ACCESS_SECRET;
            const noSecretResult = await service.login("root@example.com", "rootSecret");
            assert.equal(noSecretResult.accessToken, undefined);
            assert.equal(noSecretResult.userId, VALID_USER_ID);

            process.env.JWT_ACCESS_SECRET = "unit-test-secret-32-characters-long!";
            const withSecretResult = await service.login("root@example.com", "rootSecret");
            assert.ok(withSecretResult.accessToken);
            assert.equal(withSecretResult.message, "Login successful");
        });

        it("verifyAccessToken handles missing secret, sub/userId claims, string payload, and invalid tokens", async () => {
            const service = new RootAuthService({} as UserRepository);

            delete process.env.JWT_ACCESS_SECRET;
            await assert.rejects(
                () => service.verifyAccessToken("token"),
                (err: any) => err.statusCode === 500 && err.message === "JWT_ACCESS_SECRET is not configured"
            );

            process.env.JWT_ACCESS_SECRET = "unit-test-secret-32-characters-long!";
            const tokenWithSub = jwt.sign({ sub: VALID_USER_ID }, process.env.JWT_ACCESS_SECRET);
            assert.equal(await service.verifyAccessToken(tokenWithSub), VALID_USER_ID);

            const tokenWithUserId = jwt.sign({ userId: VALID_USER_ID }, process.env.JWT_ACCESS_SECRET);
            assert.equal(await service.verifyAccessToken(tokenWithUserId), VALID_USER_ID);

            const tokenWithoutClaims = jwt.sign({ role: "guest" }, process.env.JWT_ACCESS_SECRET);
            await assert.rejects(
                () => service.verifyAccessToken(tokenWithoutClaims),
                (err: any) => err.statusCode === 401 && err.message === "Invalid access token"
            );

            await assert.rejects(
                () => service.verifyAccessToken("malformed-jwt"),
                (err: any) => err.statusCode === 401 && err.message === "Invalid or expired access token"
            );
        });

        it("logout delegates to userRepository.logout and returns message", async () => {
            let calledWith = "";
            const repo = {
                logout: async (userId: string) => {
                    calledWith = userId;
                    return { _id: userId };
                },
            } as unknown as UserRepository;

            const result = await new RootAuthService(repo).logout(VALID_USER_ID);
            assert.equal(calledWith, VALID_USER_ID);
            assert.equal(result.message, "Logout successful");
        });
    });
});
