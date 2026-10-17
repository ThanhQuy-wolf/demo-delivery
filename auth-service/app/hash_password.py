"""Tạo chuỗi băm cho DEMO_PASSWORD_HASH trong .env.

    docker compose run --rm auth-service python -m app.hash_password "mat-khau-moi"
    # hoặc chạy thẳng bằng Python 3.12 trên máy:  python -m app.hash_password "mat-khau-moi"
"""

import getpass
import sys

from app.passwords import hash_password

if __name__ == "__main__":
    password = sys.argv[1] if len(sys.argv) > 1 else getpass.getpass("Mật khẩu: ")
    if not password:
        sys.exit("Mật khẩu rỗng.")
    print(hash_password(password))
