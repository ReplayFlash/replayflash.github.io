// @ts-check

import { teamLabel } from "./metric-labels.js";
import { sameName } from "./settings.js";

/** @typedef {{ name: string, players: { name: string, photo: string }[] }} PhotoTeam */

/**
 * Busca a foto de uma pessoa pelo nome e pelo time (nome do time como aparece, com teamLabel). Regra: o time com esse
 * nome e o jogador com o mesmo nome; sem isso, a foto de quem tem esse nome em exatamente um time; senão "" (sem foto).
 * Vale para as configurações do aparelho e para os times de um link público.
 * @param {PhotoTeam[]} teams
 * @returns {(name: string, team: string) => string}
 */
export function playerPhotoLookup(teams) {
    return (name, team) => {
        const inTeam = teams
            .filter((item) => teamLabel(item) === team)
            .flatMap((item) => item.players)
            .find((player) => sameName(player.name, name));
        if (inTeam !== undefined) {
            return inTeam.photo;
        }
        const matches = teams.flatMap((item) => item.players.filter((player) => sameName(player.name, name)));
        return matches.length === 1 ? (matches[0]?.photo ?? "") : "";
    };
}
