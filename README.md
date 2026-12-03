# VoiceOps Assistant by CyberWalla

VoiceOps Assistant is a real-time AI voice assistant designed to help users learn DevOps concepts, understand common infrastructure issues, and run safe, read-only diagnostics on a local machine.

The browser captures microphone audio and streams it to a FastAPI backend over a WebSocket connection. The backend maintains a Gemini Live session, streams the assistant's audio response back to the browser, and provides a limited set of read-only DevOps diagnostic tools.

## Features

- Real-time voice conversations powered by Gemini Live.
- Explanations of Linux, Docker, Kubernetes, Jenkins, CI/CD, networking, and troubleshooting concepts.
- Read-only checks for CPU usage, memory usage, and disk usage.
- TCP port checks.
- HTTP and HTTPS endpoint checks.
- Optional listing of running Docker containers when Docker socket access is enabled.
- Conversation transcripts and tool activity displayed in the web interface.

> **Safety:** VoiceOps is designed for learning and diagnostics. It does not provide arbitrary shell execution or destructive infrastructure operations. Docker socket access is an exception to treat carefully because access to the Docker Engine socket is highly privileged, even when the socket is mounted read-only.

## Project structure

```text
voiceops-assistant/
│
├── app/
│   ├── __init__.py
│   ├── server.py
│   ├── persona.py
│   └── tools.py
│
├── frontend/
│   ├── index.html
│   ├── main.js
│   └── pcm-processor.js
│
├── assets/
│   └── README.md
│
├── docs/
│   ├── ARCHITECTURE.md
│   ├── LOCAL_SETUP.md
│   ├── DOCKER_COMPOSE.md
│   └── TOOLS.md
│
├── Dockerfile
├── compose.yaml
├── compose.safe.yaml
│
├── pyproject.toml
├── uv.lock
├── requirements.txt
│
├── .python-version
├── .env.example
├── .gitignore
├── .dockerignore
│
├── run-local.sh
├── run-local.ps1
│
└── README.md
```

## Requirements

The setup steps in this README are for Ubuntu or another Debian-based Linux distribution.

You will need:

- Python 3.11.
- An internet connection.
- A Gemini API key from [Google AI Studio](https://aistudio.google.com/app/apikey).
- A modern web browser with microphone support.
- `uv` for Python environment and dependency management.

Docker Engine and Docker Compose v2 are optional. They are only required if you want to run the application with Docker Compose.

## Local setup on Ubuntu/Linux

Follow these steps from the root directory of the `voiceops-assistant` project.

### Step 1: Install Python and required system packages

Update the package list and install Python, the virtual-environment package, pip, and curl:

```bash
sudo apt update
sudo apt install -y python3 python3-venv python3-pip curl
```

### Step 2: Install uv

Install `uv` using the official installation script:

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
```

### Step 3: Add uv to the PATH for the current terminal

```bash
export PATH="$HOME/.local/bin:$PATH"
```

### Step 4: Verify the uv installation

```bash
uv --version
```

The command should display the installed `uv` version.

### Step 5: Add uv to the PATH permanently

Add the PATH configuration to your Bash startup file:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc
```

### Step 6: Reload the Bash configuration

```bash
source ~/.bashrc
```

### Step 7: Create the project's virtual environment

From the project root directory, run:

```bash
uv venv .venv
```

### Step 8: Activate the virtual environment

```bash
source .venv/bin/activate
```

When the environment is active, your terminal prompt will usually display `(.venv)`.

### Step 9: Install the project dependencies

Install the dependencies defined in the project configuration:

```bash
uv sync
```

### Step 10: Verify the installed packages

```bash
uv pip list
```

This displays the packages and versions installed in the active virtual environment.

### Step 11: Alternative dependency installation

Use this command only if `uv sync` does not work:

```bash
uv pip install -r requirements.txt
```

Make sure the project's virtual environment is activated before running this alternative command.

### Step 12: Create the environment configuration file

Copy the example environment file:

```bash
cp .env.example .env
```

### Step 13: Add your Gemini API key

Open the `.env` file in a text editor and add your Gemini API key in the `GOOGLE_API_KEY` setting. You can create or view an API key in [Google AI Studio](https://aistudio.google.com/app/apikey).

For example:

```env
GOOGLE_API_KEY=YOUR_GEMINI_API_KEY
```

Keep the other settings and variable names provided in `.env.example`. Do not replace the entire file with the example line above if your project requires additional configuration.

**Important security notes:**

- Never commit `.env` to Git.
- Never publish or share your Gemini API key.
- Keep `.env` out of screenshots, public repositories, and project submissions.

Your local environment setup is now complete.

## Run the application locally

### Step 14: Start the VoiceOps application

Make sure you are in the project root directory and that your virtual environment is active. Start the FastAPI application with:

```bash
uv run uvicorn app.server:app \
  --host 127.0.0.1 \
  --port 8000
```

Open the application in your browser:

```text
http://localhost:8000
```

You can also check the backend health endpoint:

```text
http://localhost:8000/api/health
```

Use `127.0.0.1` when you only need to access the application from the same machine. The application will not be directly exposed on your network through this binding.

### If port 8000 is already in use

First, check which process is using port 8000:

```bash
sudo ss -tulpn | grep ':8000'
```

You can avoid stopping the existing application by starting VoiceOps on another port, for example:

```bash
uv run uvicorn app.server:app \
  --host 127.0.0.1 \
  --port 8001
```

Then open `http://localhost:8001`.

If you have confirmed that the process using port 8000 is safe to stop, you can terminate it with:

```bash
sudo fuser -k 8000/tcp
```

> **Caution:** This command terminates the process using that port. Check the process first and do not stop an application that you still need.

## Access the application on a remote Ubuntu/EC2 server

You can run VoiceOps on a remote Ubuntu server, such as an AWS EC2 instance, and securely access its web interface through an SSH tunnel. This allows you to open the remote application at `http://localhost:8000` on your own computer without exposing the application's port publicly.

### Step 1: Start VoiceOps on the remote server

Connect to your Ubuntu server and start the application from the project directory:

```bash
uv run uvicorn app.server:app \
  --host 127.0.0.1 \
  --port 8000
```

Keep this process running.

### Step 2: Open an SSH tunnel from your local computer

Open a **new terminal on your own computer** (not inside the EC2 SSH session) and run:

```bash
ssh -i ~/YourApiKeyFile.pem \
  -L 8000:127.0.0.1:8000 \
  ubuntu@<EC2_PUBLIC_IP>
```

Replace:

- `~/YourApiKeyFile.pem` with the path to your EC2 private key file.
- `<EC2_PUBLIC_IP>` with your EC2 instance's public IP address or public DNS name.

The `-L` option forwards port 8000 on your computer to port 8000 on the remote server through the encrypted SSH connection. Keep the SSH session open while using the application.

### Step 3: Open VoiceOps in your local browser

On your own computer, open:

```text
http://localhost:8000
```

Your browser connects to the remote VoiceOps application through the SSH tunnel. You do not need to expose port 8000 in the EC2 security group; allow SSH access on port 22 only from trusted client IP addresses, according to your security requirements.

### If local port 8000 is already in use

Use a different local port while keeping the remote application port at 8000. For example:

```bash
ssh -i ~/YourApiKeyFile.pem \
  -L 8001:127.0.0.1:8000 \
  ubuntu@<EC2_PUBLIC_IP>
```

Then open:

```text
http://localhost:8001
```

## Run with Docker Compose (optional)

Docker Compose is an alternative to the Python virtual-environment setup. It is not required when following the local `uv` setup above.

### Standard Compose setup

The standard Compose configuration enables the Docker-container listing tool by mounting the Docker socket:

```bash
docker compose up --build
```

Open:

```text
http://localhost:8000
```

Useful commands:

```bash
docker compose ps
docker compose logs -f voiceops
docker compose down
```

**Security warning:** Access to `/var/run/docker.sock` is highly privileged. A read-only bind mount does not make Docker socket API access unprivileged. Use the standard Compose configuration only on a trusted machine and only when you need Docker-container visibility.

### Safer Compose setup without Docker socket access

To run the application without Docker socket access, use:

```bash
docker compose -f compose.safe.yaml up --build
```

This configuration is preferable when you do not need the Docker-container listing feature.

## Using the application

1. Open the VoiceOps web interface.
2. Click **Start Live Session**.
3. Allow microphone access when your browser asks for permission.
4. Ask a DevOps question or request one of the supported diagnostics.

Example prompts:

```text
What's my CPU usage?
Check memory usage.
Check disk space.
Show running Docker containers.
Check port 8080 on 127.0.0.1.
Check http://localhost:8080/health.
Explain CrashLoopBackOff.
What's the difference between a Docker image and a container?
How would you troubleshoot a failed Jenkins pipeline?
```

For conceptual questions, Gemini responds directly. For supported diagnostic requests, Gemini can call an available read-only tool. The interface displays the transcript, tool activity, and result.

## Important localhost behavior in Docker

When VoiceOps runs directly on your machine:

```text
localhost -> your host machine
```

When VoiceOps runs inside a Docker container:

```text
localhost -> the VoiceOps container
```

Therefore, a service running on your host may not be reachable from the application container through `localhost`. On Docker Desktop, `host.docker.internal` is commonly used to reach the host. On Linux, availability of this hostname depends on the Docker configuration; configure the host-gateway mapping when necessary.

For example, depending on your environment, a diagnostic request may look like:

```text
Check port 8080 on host.docker.internal.
Check http://host.docker.internal:8080/health.
```

## Documentation

Additional project documentation is available in the `docs/` directory:

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — application architecture and runtime flow.
- [`docs/LOCAL_SETUP.md`](docs/LOCAL_SETUP.md) — local installation and execution details.
- [`docs/DOCKER_COMPOSE.md`](docs/DOCKER_COMPOSE.md) — Docker Compose configuration and usage.
- [`docs/TOOLS.md`](docs/TOOLS.md) — available read-only tools and their safety boundaries.

## Troubleshooting

| Problem | What to check |
|---|---|
| `uv: command not found` | Confirm that `$HOME/.local/bin` is in your PATH, then run `source ~/.bashrc`. |
| Dependency installation fails | Activate `.venv`, check your internet connection, and try the `uv pip install -r requirements.txt` alternative. |
| The application cannot start | Check that dependencies are installed, `.env` exists, and the required environment variables are configured. |
| Port 8000 is busy | Inspect listening ports with `sudo ss -tulpn`, then start the application on another port or stop the confirmed process. |
| Microphone is not working | Check browser microphone permissions and confirm that the microphone is available to the operating system. |
| Gemini connection fails | Check your internet connection, API key, and Gemini configuration in `.env`. |
| Remote page does not load | Confirm that the VoiceOps server is running on the EC2 instance, the SSH tunnel is still open, and the local browser is using the forwarded port. |

## Project safety and limitations

VoiceOps is intended as an educational assistant and a local diagnostic demo. Its tools are deliberately limited to read-only inspection. Do not add arbitrary command execution or destructive infrastructure operations without a separate security review, explicit authorization, and appropriate safeguards.