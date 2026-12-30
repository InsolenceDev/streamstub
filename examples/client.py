"""Run with streamstub run examples/retry.json -- python examples/client.py."""
import os
import re

from openai import OpenAI

url = os.getenv("OPENAI_BASE_URL", "http://127.0.0.1:4010/v1")
if not re.fullmatch(r"http://127\.0\.0\.1:\d+/v1", url):
    raise ValueError("Use the local stub URL")
with OpenAI(api_key="local-only", base_url=url, max_retries=1) as client:
    with client.responses.stream(model="stub", input="Check the build") as stream:
        for event in stream:
            if event.type == "response.output_text.delta":
                print(event.delta, end="", flush=True)
        assert stream.get_final_response().status == "completed"
print()
