import logging
import os
import secrets
from typing import Optional
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials

HOST_TOKEN = os.environ.get("HOST_TOKEN", "")

# auto_error=False позволяет запросу пройти, даже если заголовка Authorization нет (для гостей)
security = HTTPBearer(auto_error=False)
log = logging.getLogger("invest")

def get_current_user(credentials: Optional[HTTPAuthorizationCredentials] = Depends(security)) -> dict:
    if not credentials:
        return {"role": "guest"}
    
    token = credentials.credentials
    # Если токен совпадает с HOST_TOKEN — это ведущий
    if HOST_TOKEN and secrets.compare_digest(token, HOST_TOKEN):
        return {"role": "host"}
        
    # Во всех остальных случаях (например, мусорный токен) — гость
    log.warning("Rejected invalid bearer token (prefix: %s...)", token[:6])
    return {"role": "guest"}

def require_host(user: dict = Depends(get_current_user)):
    if user.get("role") != "host":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the host can perform this action."
        )
    return user
