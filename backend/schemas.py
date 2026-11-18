from pydantic import BaseModel


class UserRegister(BaseModel):
    username: str
    email: str
    phone: str | None = None
    password: str

class UserLogin(BaseModel):
    username: str
    password: str
