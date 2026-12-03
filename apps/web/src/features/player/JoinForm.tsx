import { NAME_MAX_LENGTH, playerNameSchema, removeInvisibleCharacters } from '@zubatto-quiz/protocol';
import { useLayoutEffect, useRef, useState, type SubmitEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';

import type { JoinNotice } from './player-room';

interface JoinFormProps {
  /** 断られて戻ったときの理由。初めての入力では null */
  notice: JoinNotice | null;
  /** 入力欄に最初から入れておく名前。名前がかぶったときは、かぶった名前を残す */
  defaultName: string;
  /** protocol の playerNameSchema に通った名前（前後の空白を除いたもの）で呼ぶ */
  onJoin: (name: string) => void;
}

/**
 * 名前の入力（F2）。押すまで接続は開かない。名前を入れているあいだに、未確認の接続が10秒で閉じられないため（ADR 0004）。
 * 名前は送る前に protocol のスキーマで確かめる。通らない名前を送っても、部屋の DO は invalid_message を返すだけなので
 */
export function JoinForm({ notice, defaultName, onJoin }: JoinFormProps) {
  const [inputError, setInputError] = useState<string | null>(null);
  const error = inputError ?? (notice === 'name_taken' ? nameTakenMessage(defaultName) : null);
  const nameInput = useRef<HTMLInputElement>(null);

  // 名前がかぶると、押した「参加する」は「部屋に入っています…」に替わって消え、フォーカスが body へ落ちる（#331）。
  // この入力欄は戻るたびに作り直されるので、作ったときに誤りを出した名前の欄へ入れ、誤りを読ませてそのまま打ち直せるようにする。
  // resume_failed は開いたときの resume で起きるので、押した操作のあとではない。フォーカスは動かさない
  useLayoutEffect(() => {
    if (notice === 'name_taken') {
      nameInput.current?.focus();
    }
  }, [notice]);

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const raw = new FormData(event.currentTarget).get('name');
    const result = playerNameSchema.safeParse(typeof raw === 'string' ? raw : '');
    if (!result.success) {
      setInputError(invalidNameMessage(typeof raw === 'string' ? raw : ''));
      return;
    }
    setInputError(null);
    onJoin(result.data);
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-5 pt-14 pb-24">
      {notice === 'resume_failed' ? (
        <>
          <h1 tabIndex={-1} className="text-title font-bold focus-target">
            前回の参加には戻れませんでした
          </h1>
          <p className="mt-4 text-body text-muted-foreground">
            参加してから時間がたったか、参加の手続きが途中で切れたため、前回の名前と得点では戻れません。新しく名前を入れて参加してください。
          </p>
        </>
      ) : (
        <h1 tabIndex={-1} className="font-logo text-display focus-target">
          ズバッと
          <br />
          クイズ
        </h1>
      )}

      <form className="mt-12 flex flex-col gap-cluster" noValidate onSubmit={handleSubmit}>
        <Field label="名前" hint="ランキングに出る名前です。同じ部屋の人とかぶらない名前にしてください。" error={error}>
          <Input
            ref={nameInput}
            name="name"
            // nickname は HTML の仕様にある値（MDN で確かめた、2026-10-28）。oxlint 1.87.0 の一覧に抜けている
            // oxlint-disable-next-line jsx-a11y/autocomplete-valid
            autoComplete="nickname"
            defaultValue={defaultName}
            placeholder="例: たろう"
          />
        </Field>
        <Button type="submit" size="lg">
          参加する
        </Button>
      </form>
    </main>
  );
}

function nameTakenMessage(name: string): string {
  return `「${name}」はこの部屋でもう使われています。別の名前を入れてください。`;
}

/** playerNameSchema に通らなかった理由を、入れた人に分かる言葉にする */
function invalidNameMessage(raw: string): string {
  const name = raw.trim();
  // 見えない文字（ZWJ、点字の空白など）だけの名前は、空に見えるので空と同じ文を出す。集合は playerNameSchema と同じ
  if (removeInvisibleCharacters(name).trim() === '') {
    return '名前を入れてください。';
  }
  if ([...name].length > NAME_MAX_LENGTH) {
    return `名前は${NAME_MAX_LENGTH}文字までです。`;
  }
  return '使えない文字が入っています。';
}
