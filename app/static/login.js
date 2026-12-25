import { terrain } from "./terrain.js";

terrain();

const form = document.getElementById("loginForm");
const email = document.getElementById("emailInput");
const password = document.getElementById("passwordInput");
const error = document.getElementById("loginError");
const button = form.querySelector("button");

form.addEventListener("submit", async function (event) {
    event.preventDefault();
    error.textContent = "";
    button.disabled = true;
    button.textContent = "Logging in…";

    try {
        const response = await fetch("/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: email.value, password: password.value })
        });

        if (response.ok) {
            const data = await response.json();
            localStorage.setItem("token", data.access_token);
            window.location.href = "/panel";
            return;
        }
        error.textContent = response.status === 401
            ? "This email and password do not match. Check both and try again."
            : "The server could not log you in. Try again in a minute.";
        password.select();
    } catch {
        error.textContent = "No connection to the server. Check your internet and try again.";
    }
    button.disabled = false;
    button.textContent = "Log in";
});
