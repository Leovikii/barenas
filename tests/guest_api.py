"""Authenticated requests and console checks for the isolated Debian guest."""
from http.cookiejar import CookieJar
from urllib.request import build_opener, HTTPCookieProcessor, Request
from urllib.error import HTTPError
from http.client import HTTPConnection
import json

def connect(send, wait, password, default, *, setup=False):
    cookies = CookieJar()
    client = build_opener(HTTPCookieProcessor(cookies))
    origin = "http://127.0.0.1"

    def api(payload=None, path=default, expected="", disconnect_after=None, *, respond_async=False):
        if path == "events":
            with client.open(origin + "/api/v1/events", timeout=10) as stream:
                for line in stream:
                    if line.strip()==b"event: task.progress":
                        return json.loads(next(stream).removeprefix(b"data: "))
            raise AssertionError("Missing task state")
        req = Request(origin + "/api/v1/" + path,
                      data=json.dumps(payload).encode() if payload else None,
                      headers={"Content-Type": "application/json", "Origin": origin})
        if respond_async:
            req.add_header("Prefer", "respond-async")
        if path.endswith("&follow=1"):
            return client.open(req, timeout=8)
        if disconnect_after:
            cookies.add_cookie_header(req)
            conn=HTTPConnection("127.0.0.1",80,timeout=10)
            try:
                conn.request("POST",req.selector,req.data,dict(req.header_items()))
                guest(disconnect_after)
            finally:
                conn.close()
            return
        try:
            with client.open(req, timeout=220) as res:
                if respond_async:
                    assert res.status == 202, res.status
                result = None if res.status == 204 else json.load(res)
        except HTTPError as e:
            if isinstance(expected,int):
                assert e.code==expected, e.code
                return
            body = json.load(e)
            if isinstance(expected,dict):
                assert e.code==409 and expected.items() <= body.items() and body["error"], body
                return
            text = body["error"]
            if expected is None and e.code==409:
                return text
            assert expected and e.code == 409 and expected in text, (e.code, text)
            return
        assert not expected, expected
        return result

    def guest(command):
        send(command + "; echo fixture-ok")
        wait(b"fixture-ok")

    api({"username": "test", "password": password}, "setup" if setup else "session")
    return api,guest
