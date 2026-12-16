import socket
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
VENV_PYTHON = BASE_DIR / ".venv" / "Scripts" / "python.exe"
URL = "http://127.0.0.1:8090"


def obtener_ip_lan():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"


def abrir_navegador():
    time.sleep(1.5)
    webbrowser.open(URL)


def main():
    python_exe = str(VENV_PYTHON) if VENV_PYTHON.exists() else sys.executable
    env_file = BASE_DIR / ".env"
    excel_file = BASE_DIR / "data" / "precios.xlsx"

    if not env_file.exists():
        print("Falta el archivo .env en la raíz del proyecto.")
        sys.exit(1)
    if not excel_file.exists():
        print("Aviso: no se encontró data/precios.xlsx (se usará la BD existente si ya fue importada).")

    ip_lan = obtener_ip_lan()
    print("=" * 58)
    print("  Cannon Web — Servidor de prueba local + LAN")
    print(f"  PC:       {URL}")
    print(f"  Teléfono: http://{ip_lan}:8090")
    print("  Claves de desarrollo (.env): usuario='cannon-dev' | admin='admin-dev'")
    print("  Presiona Ctrl+C para detener el servidor.")
    print("=" * 58)

    threading.Thread(target=abrir_navegador, daemon=True).start()

    try:
        subprocess.run(
            [python_exe, "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8090"],
            cwd=str(BASE_DIR),
            check=False,
        )
    except KeyboardInterrupt:
        print("\nServidor detenido.")


if __name__ == "__main__":
    main()
