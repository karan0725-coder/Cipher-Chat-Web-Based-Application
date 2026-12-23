from pydantic import BaseModel, field_validator
import re


class UserRegister(BaseModel):
    username: str
    email: str
    phone: str | None = None
    password: str

    @field_validator("email")
    @classmethod
    def validate_email(cls, value):
        value = value.strip().lower()

        pattern = r"[a-z0-9]+(\.[a-z0-9]+)*@gmail\.com"

        if not re.fullmatch(pattern, value):
            raise ValueError(
                "Please enter a valid @gmail.com address."
            )

        return value


class UserLogin(BaseModel):
    username: str
    password: str
