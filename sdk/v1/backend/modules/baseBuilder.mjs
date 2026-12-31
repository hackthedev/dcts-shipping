import {sanitizeHTML, stripHTML} from "../../../../modules/functions/sanitizing/functions.mjs";
import Tools from "./tools.mjs";


export default class BaseBuilder {
    check(key, value) {
        const validator = this.constructor.validators[key];
        if (!validator) throw new Error(`Unknown key: ${key}`);

        const [check, error] = validator;
        if (!check(value)) throw new Error(error ?? `Invalid value for ${key}`);
    }

    setValue(key, value, allowHTML = false) {
        if (value === undefined) value = null;
        this.check(key, value);

        const clean = typeof value === "string"
            ? (allowHTML ? sanitizeHTML(value) : stripHTML(value))
            : value;

        Tools.set(this.data, key, clean);
        return this;
    }

    validate() {
        const errors = [];

        for (const [key, [check, error]] of Object.entries(this.constructor.validators)) {
            if (!check(Tools.get(this.data, key))) errors.push(error ?? `Invalid value for ${key}`);
        }

        return {valid: errors.length === 0, errors};
    }

    toJSON() {
        return structuredClone(this.data);
    }
}
