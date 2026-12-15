import {describe, expect, test} from "bun:test";
import Logger, {highlightLogGroups} from "../../modules/functions/logger.mjs";

describe("terminal logger helpers", () => {
    test("highlights supported groups in strings", () => {
        const base = Logger.colors.fgCyan;
        const highlight = Logger.colors.bright + Logger.colors.fgYellow;
        const output = highlightLogGroups(
            "round (one) curly {two} square [three] angle >four< guillemet \u00bbfive\u00ab",
            base,
        );

        for (const group of ["(one)", "{two}", "[three]", ">four<", "\u00bbfive\u00ab"]) {
            expect(output).toContain(
                `${Logger.colors.reset}${highlight}${group}${Logger.colors.reset}${base}`,
            );
        }
    });

    test("does not format non-string values", () => {
        const error = new Error("test");

        expect(highlightLogGroups(error)).toBe(error);
    });

    test("accepts custom bracket colors and can be disabled", () => {
        const base = Logger.colors.fgWhite;
        const message = "(one) {two} [three] >four< \u00bbfive\u00ab";
        const custom = {
            "()": Logger.colors.fgRed,
            "{}": Logger.colors.fgGreen,
            "[]": Logger.colors.fgBlue,
            "><": Logger.colors.fgCyan,
            "\u00bb\u00ab": Logger.colors.fgMagenta,
        };
        const output = highlightLogGroups(message, base, {
            bracketColors: custom,
        });

        for (const [group, color] of Object.entries(custom)) {
            const content = {
                "()": "(one)",
                "{}": "{two}",
                "[]": "[three]",
                "><": ">four<",
                "\u00bb\u00ab": "\u00bbfive\u00ab",
            }[group];
            expect(output).toContain(
                `${Logger.colors.reset}${color}${content}${Logger.colors.reset}${base}`,
            );
        }
        expect(highlightLogGroups(message, base, {highlight: false})).toBe(message);
    });

    test("sensitive returns only a hidden value", () => {
        const hidden = "\x1b[38;2;0;255;255m"
            + "\x1b[48;2;0;255;255m";
        const output = Logger.sensitive("secret");

        expect(output).toBe(
            `${hidden}secret${Logger.colors.reset}${Logger.colors.fgCyan}`,
        );
        expect(output).not.toContain("\u00bb");
        expect(output).not.toContain("\u00ab");
    });
});
