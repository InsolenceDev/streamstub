"""Exercise two SDK streaming accumulators against a disposable local instance."""
import json
import os
import re

from openai import OpenAI

url = os.environ["OPENAI_BASE_URL"]
assert re.fullmatch(r"http://127\.0\.0\.1:\d+/v1", url)
with OpenAI(api_key="local-only", base_url=url, max_retries=1) as client:
    with client.responses.stream(model="stub", input="Check the build") as stream:
        response = stream.get_final_response()
        assert response.output_text == "The build passed on retry."
    with client.responses.stream(model="stub", input="Get branch") as stream:
        tool = stream.get_final_response().output[0]
        assert tool.name == "get_build"
        assert json.loads(tool.arguments) == {"branch": "main"}
    chat = {"model": "stub", "messages": [{"role": "user", "content": "Check"}]}
    with client.chat.completions.stream(**chat) as stream:
        answer = stream.get_final_completion()
        assert answer.choices[0].message.content == "All checks passed."
    assert client.responses.create(model="stub", input="OK?").output_text == "OK"
    assert client.chat.completions.create(**chat).choices[0].message.content == "OK"
print("Python SDK verified retry, text, function arguments and both JSON endpoints")
