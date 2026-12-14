import getpass
import secrets
import shutil
import subprocess
import sys
from pathlib import Path

import bcrypt

BASE_DIR = Path(__file__).resolve().parent.parent


def run(cmd):
    print(f"$ {' '.join(cmd)}")
    subprocess.run(cmd, check=True)


def main():
    if sys.platform != "linux":
        print("Este instalador está pensado para Ubuntu Server 24.04.")
        sys.exit(1)

    destino = Path("/srv/cannon")
    destino.mkdir(parents=True, exist_ok=True)
    (destino / "data" / "respaldos").mkdir(parents=True, exist_ok=True)

    for carpeta in ("app", "static", "deploy"):
        src = BASE_DIR / carpeta
        dst = destino / carpeta
        if src.resolve() != dst.resolve():
            shutil.copytree(src, dst, dirs_exist_ok=True)

    shutil.copy2(BASE_DIR / "requirements.txt", destino / "requirements.txt")

    venv_dir = destino / ".venv"
    if not venv_dir.exists():
        run([sys.executable, "-m", "venv", str(venv_dir)])

    pip_bin = str(venv_dir / "bin" / "pip")
    run([pip_bin, "install", "--upgrade", "pip"])
    run([pip_bin, "install", "-r", str(destino / "requirements.txt")])

    env_path = destino / ".env"
    if not env_path.exists():
        print("\nConfiguración inicial de claves (solo se guarda el hash bcrypt):")
        clave_user = getpass.getpass("Clave compartida (usuarios): ").strip()
        clave_admin = getpass.getpass("Clave administrador: ").strip()
        if len(clave_user) < 4 or len(clave_admin) < 4:
            print("Las claves deben tener al menos 4 caracteres.")
            sys.exit(1)

        hash_u = bcrypt.hashpw(clave_user.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
        hash_a = bcrypt.hashpw(clave_admin.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
        secret = secrets.token_urlsafe(32)

        env_path.write_text(
            f"CLAVE_USUARIO_HASH={hash_u}\n"
            f"CLAVE_ADMIN_HASH={hash_a}\n"
            f"SECRET_KEY={secret}\n"
            "COOKIE_SECURE=true\n"
            "CAMPANA_ACTIVA=true\n"
            "CAMPANA_NOMBRE=Esta Navidad regala Cannon\n"
            "CAMPANA_FIN=2026-12-31\n",
            encoding="utf-8",
        )
        env_path.chmod(0o600)

    run(["chown", "-R", "www-data:www-data", str(destino)])
    shutil.copy2(destino / "deploy" / "cannon-web.service", "/etc/systemd/system/cannon-web.service")
    run(["systemctl", "daemon-reload"])
    run(["systemctl", "enable", "--now", "cannon-web.service"])
    run(["systemctl", "status", "cannon-web.service", "--no-pager"])

    print("\nCannon Web desplegado en http://127.0.0.1:8095")


if __name__ == "__main__":
    main()
