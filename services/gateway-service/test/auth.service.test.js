const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

const User = require("../src/models/User");
const authService = require("../src/services/auth.service");

describe("Gateway Auth Service", () => {
    const origFindOne = User.findOne;
    const origCreate = User.create;
    const prevSecret = process.env.JWT_SECRET;

    afterEach(() => {
        User.findOne = origFindOne;
        User.create = origCreate;
        if (prevSecret === undefined) {
            delete process.env.JWT_SECRET;
        } else {
            process.env.JWT_SECRET = prevSecret;
        }
    });

    it("rejects invalid registration input", async () => {
        await assert.rejects(
            () => authService.registerUser({ name: "A", email: "a@b.com", password: "password123" }),
            (err) => err.statusCode === 400
        );

        await assert.rejects(
            () => authService.registerUser({ name: "Alice", email: "bad-email", password: "password123" }),
            (err) => err.statusCode === 400
        );

        await assert.rejects(
            () => authService.registerUser({ name: "Alice", email: "alice@example.com", password: "short" }),
            (err) => err.statusCode === 400
        );
    });

    it("registers and logs in a user returning a verifiable JWT", async () => {
        process.env.JWT_SECRET = "test_secret_that_is_at_least_32_characters_long";
        let savedUser = null;

        User.findOne = (query) => {
            if (!savedUser || query.email !== savedUser.email) {
                return {
                    select: async () => null
                };
            }
            return {
                select: async () => savedUser
            };
        };

        User.create = async (doc) => {
            savedUser = { _id: "6b2654a41d956d2168384810", ...doc };
            return savedUser;
        };

        // First register lookup checks User.findOne({ email }) directly
        const origLookup = User.findOne;
        User.findOne = () => null;
        const registered = await authService.registerUser({
            name: "Alice",
            email: "Alice@Example.com",
            password: "strongpassword"
        });
        assert.equal(registered.email, "alice@example.com");

        User.findOne = origLookup;
        const loginResult = await authService.loginUser({
            email: "alice@example.com",
            password: "strongpassword"
        });

        const decoded = jwt.verify(loginResult.token, process.env.JWT_SECRET);
        assert.equal(decoded.userId, "6b2654a41d956d2168384810");
    });
});
